import { dubaiInput, fromDubaiInput } from '@/lib/manifestRange';

const DAY = 24 * 60 * 60 * 1000;

export const REPORT_PRESETS = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: 'month', label: 'This month' },
  { value: 'lastMonth', label: 'Last month' },
  { value: 'year', label: 'This year' },
];

export function reportPresetRange(preset, now = new Date()) {
  const today = dubaiInput(now).slice(0, 10);
  const midnight = fromDubaiInput(`${today}T00:00`).getTime();
  const [year, month] = today.split('-').map(Number);
  const monthStart = (y, m) => fromDubaiInput(`${y}-${String(m).padStart(2, '0')}-01T00:00`).getTime();
  let start = midnight;
  let end = midnight + DAY;
  if (preset === 'yesterday') {
    start = midnight - DAY;
    end = midnight;
  } else if (preset === '7d') start = midnight - 6 * DAY;
  else if (preset === '30d') start = midnight - 29 * DAY;
  else if (preset === 'month') start = monthStart(year, month);
  else if (preset === 'lastMonth') {
    start = month === 1 ? monthStart(year - 1, 12) : monthStart(year, month - 1);
    end = monthStart(year, month);
  } else if (preset === 'year') start = monthStart(year, 1);
  return { from: dubaiInput(start), to: dubaiInput(end) };
}
