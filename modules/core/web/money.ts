import { centsText } from '../shared/index';

/** 金额（分）给人看：“1,234.50”，写法就是 modules/core/shared 的 centsText；没有值、不是数写“—”。 */
export function yuan(cents: unknown) {
  if (cents === null || cents === undefined || cents === '') return '—';
  const n = Number(cents);
  return Number.isFinite(n) ? centsText(n) : '—';
}

