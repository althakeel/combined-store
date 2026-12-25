async function postCopy(body) {
  const response = await fetch('/api/product/copy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || 'Could not send products');
  return payload;
}

export async function previewSend(body) {
  return postCopy({
    ...body,
    list: true,
    preview: true,
    offset: 0,
    limit: 200,
  });
}

export async function sendInBatches({ body, onProgress }) {
  if (body.scope === 'one' || (!body.scope && body.sku)) {
    const result = await postCopy(body);
    return { sent: 1, unpublished: result.published ? 0 : 1, errors: [], samples: [result], result };
  }

  let sent = 0;
  let unpublished = 0;
  const errors = [];

  if (body.scope === 'selected') {
    const items = Array.isArray(body.items) ? body.items : [];
    for (let index = 0; index < items.length; index += 200) {
      const batch = items.slice(index, index + 200);
      onProgress?.(`Sending ${Math.min(index + batch.length, items.length)} of ${items.length}…`);
      const result = await postCopy({
        items: batch,
        fromStore: body.fromStore,
        toStore: body.toStore,
        priceRule: body.priceRule,
        copyOptions: body.copyOptions,
      });
      sent += result.sent || 0;
      unpublished += result.unpublished || 0;
      if (result.errors?.length) errors.push(...result.errors);
    }
    return { sent, unpublished, errors, total: items.length };
  }

  while (true) {
    const listed = await previewSend({ ...body, offset: 0, limit: 200 });
    const total = listed.count || 0;
    const batch = listed.batch || [];
    if (!batch.length) break;
    onProgress?.(`Sending ${sent + batch.length} of ${sent + total}…`);
    const result = await postCopy({
      items: batch,
      fromStore: body.fromStore,
      toStore: body.toStore,
      priceRule: body.priceRule,
      copyOptions: body.copyOptions,
    });
    sent += result.sent || 0;
    unpublished += result.unpublished || 0;
    if (result.errors?.length) errors.push(...result.errors);
    if ((result.sent || 0) === 0) break;
  }

  return { sent, unpublished, errors, total: sent };
}
