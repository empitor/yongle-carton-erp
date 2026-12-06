import { yuan } from '../../core/web/index';

/* 金额（分）的输入：财务的表单按分录金额，填的文字换成分、分放回输入框。给人看的金额用基础的 yuan。 */

/** “1,234.5” 转 123450。超过两位小数或不是数字时抛错，不四舍五入。 */
export function toCents(text: string) {
  const v = text.replace(/[,，\s]/g, '');
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(v);
  if (!m) throw new Error('金额只能填数字，最多两位小数：' + text);
  const n = Number(m[2]) * 100 + Number((m[3] || '').padEnd(2, '0'));
  if (!Number.isSafeInteger(n)) throw new Error('金额太大：' + text);
  return m[1] ? -n : n;
}
/** 金额（分）放进输入框的写法：“1234.50”，不带千分位；没有值是空串。给人看的用 yuan。 */
export const centsInput = (c: unknown) =>
  c === null || c === undefined || c === '' ? '' : yuan(c).replace(/,/g, '');
