import { NextResponse } from 'next/server';
import { startStockSync } from '@/lib/stockSyncWatcher';

export const ORDER_STEPS = [
  { id: 'duplicates', label: 'Checking duplicate customers', short: 'Duplicates', weight: 35, unit: 'stores' },
  { id: 'load', label: 'Loading orders', short: 'Orders', weight: 65, unit: 'stores' },
];

export const PRODUCT_STEPS = [
  { id: 'load', label: 'Loading products', short: 'Products', weight: 70, unit: 'stores' },
  { id: 'match', label: 'Matching products between stores', short: 'Matching', weight: 15, unit: 'SKUs' },
  { id: 'images', label: 'Loading product images', short: 'Images', weight: 15 },
];

export const COMPARE_STEPS = [
  { id: 'load', label: 'Loading products from both stores', short: 'Products', weight: 55, unit: 'stores' },
  { id: 'match', label: 'Comparing products by SKU', short: 'Comparing', weight: 10 },
  { id: 'details', label: 'Comparing product details', short: 'Details', weight: 25 },
  { id: 'images', label: 'Loading product images', short: 'Images', weight: 10 },
];

export const COST_STEPS = [
  { id: 'load', label: 'Loading product costs', short: 'Costs', weight: 70, unit: 'stores' },
  { id: 'match', label: 'Matching costs between stores', short: 'Matching', weight: 15 },
  { id: 'images', label: 'Loading product images', short: 'Images', weight: 15 },
];

export const INVENTORY_STEPS = [
  { id: 'load', label: 'Loading inventory', short: 'Inventory', weight: 70, unit: 'stores' },
  { id: 'match', label: 'Matching stock between stores', short: 'Matching', weight: 15 },
  { id: 'images', label: 'Loading product images', short: 'Images', weight: 15 },
];

export const SUPPLIER_STEPS = [
  { id: 'load', label: 'Loading suppliers and products', short: 'Suppliers', weight: 80, unit: 'stores' },
  { id: 'match', label: 'Calculating supplier stock', short: 'Stock totals', weight: 20 },
];

export const OVERVIEW_STEPS = [
  { id: 'orders', label: 'Counting orders', short: 'Orders', weight: 30, unit: 'checks' },
  { id: 'products', label: 'Counting products and stock', short: 'Products', weight: 30, unit: 'checks' },
  { id: 'revenue', label: 'Calculating revenue', short: 'Revenue', weight: 20, unit: 'checks' },
  { id: 'recent', label: 'Loading latest orders and trends', short: 'Trends', weight: 20, unit: 'checks' },
];

export async function progressResponse(request, steps, load) {
  startStockSync();
  if (new URL(request.url).searchParams.get('progress') !== '1') {
    return NextResponse.json(await load(undefined));
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let open = true;
      const send = (payload) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
        } catch {
          open = false;
        }
      };
      const started = Date.now();
      const timings = [];
      let current = null;
      let lastSent = 0;
      const totalWeight = steps.reduce((sum, step) => sum + step.weight, 0);
      const plan = steps.map(({ id, label, short }) => ({ id, label, short: short || label }));

      const finishStep = () => {
        if (current) timings.push({ id: current.id, label: current.label, ms: Date.now() - current.at });
      };

      let parallel = null;
      const onProgress = (id, done = 0, total = 0) => {
        if (id === 'parallel') {
          parallel = done;
          const sum = parallel.reduce((acc, item) => acc + item.done, 0);
          const all = parallel.reduce((acc, item) => acc + item.total, 0);
          const now = Date.now();
          if (now - lastSent < 100 && sum !== all) return;
          lastSent = now;
          const next = parallel.find((item) => item.done < item.total) || parallel.at(-1);
          const step = steps.find((item) => item.id === next.id);
          send({
            type: 'progress',
            percent: Math.min(99, Math.round((sum / Math.max(1, all)) * 100)),
            step: step.id,
            label: step.label,
            detail: `${sum} of ${all} checks`,
            fraction: next.total ? next.done / next.total : 0,
            fractions: Object.fromEntries(parallel.map((item) => [item.id, item.total ? item.done / item.total : 0])),
            elapsed: now - started,
            timings: parallel.filter((item) => item.done >= item.total).map((item) => ({ id: item.id, label: steps.find((s) => s.id === item.id).label, ms: item.ms })),
          });
          return;
        }
        const index = steps.findIndex((step) => step.id === id);
        if (index < 0) return;
        const step = steps[index];
        const changed = current?.id !== id;
        if (changed) {
          finishStep();
          current = { ...step, at: Date.now() };
        }
        const now = Date.now();
        if (!changed && now - lastSent < 150 && done !== total) return;
        lastSent = now;
        const before = steps.slice(0, index).reduce((sum, item) => sum + item.weight, 0);
        const fraction = total > 0 ? Math.min(1, done / total) : 0;
        send({
          type: 'progress',
          percent: Math.min(99, Math.round(((before + step.weight * fraction) / totalWeight) * 100)),
          step: id,
          label: step.label,
          detail: total > 0 && step.unit ? `${done} of ${total} ${step.unit}` : '',
          fraction,
          elapsed: now - started,
          timings,
        });
      };

      send({ type: 'progress', percent: 0, label: 'Starting', detail: '', elapsed: 0, timings: [], plan });
      try {
        const data = await load(onProgress);
        finishStep();
        if (parallel) {
          for (const item of parallel) timings.push({ id: item.id, label: steps.find((s) => s.id === item.id).label, ms: item.ms || Date.now() - started });
        }
        send({ type: 'done', data, timings, elapsed: Date.now() - started });
      } catch (error) {
        console.error('Load failed', error);
        send({ type: 'error', error: error?.message || 'Could not load data' });
      } finally {
        if (open) controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}
