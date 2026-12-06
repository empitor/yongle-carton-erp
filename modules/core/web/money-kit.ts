// 只有前端用的金额写法：币种叫法、金额和明细单价的显示、预估成本元和分互换、税率输入的步长，经出口的 moneyKit 给各模块前端。
// 只用两端都用的金额规则（modules/core/shared/ 的 precision.ts、display-amount.ts、currency.ts、tax-rate.ts）拼，不另算一套。
import {
  CENTS_PER_YUAN,
  MAX_PRICE_YUAN,
  currencyNames,
  displayAmount,
  legacyCents,
  percentFromTaxRateBp,
  plainPrice,
  priceFromCents,
} from '../shared/index';

/** 存的币种代码换成叫法；没登记的原样返回 */
export const currencyName = (code: string | null | undefined) =>
  code && Object.hasOwn(currencyNames, code) ? currencyNames[code] : code || '';

/** 税率输入框的步长：库里按万分比存，百分数最多两位小数 */
export const TAX_PERCENT_STEP = percentFromTaxRateBp(1);

/** 金额：千分位、两位小数起，多余尾零去掉；空的、算不出来的写“待定”（单据流转、识别导入、助手的页面共用） */
export function amountText(value: string | number | null | undefined) {
  if (value == null || value === '') return '待定';
  try {
    return displayAmount(String(value));
  } catch {
    return '待定';
  }
}

/**
 * 导入预览里明细单价给人看的写法（AI 导入页、助手的订单任务卡共用）：有精确单价按全站单价写法（plainPrice），
 * 只有分的按分换成元，都没有写“待定”。
 */
export function linePrice(line: { unitPriceExact?: string | null; unitPriceCents?: number | null }) {
  if (line.unitPriceExact != null) return plainPrice(line.unitPriceExact);
  const cents = line.unitPriceCents;
  if (typeof cents === 'number' && Number.isSafeInteger(cents)) return plainPrice(priceFromCents(cents));
  return '待定';
}

/**
 * 订单预估成本（分）放进编辑框的元：100 → “1”、250 → “2.5”，整数乘 100 用 BigInt。
 * 没有值写空串；不是整数的原样写出来，留给保存校验去拦。订单编辑窗和数据管理都用它。
 */
export function costYuan(cents: unknown) {
  if (cents == null || cents === '') return '';
  const n = Number(cents);
  return Number.isSafeInteger(n) ? plainPrice(priceFromCents(n), 0) : String(cents);
}

/**
 * 订单预估成本填的元 → 分（legacyCents，BigInt，不用浮点乘）：非负、最多两位小数、不超过一百万元（MAX_PRICE_YUAN，
 * 和服务端金额上限同一个数）。空着、不是数、小数超过两位、超上限都抛出中文原因；空着算不算“没填”由调用方定。
 */
export function costCents(value: string) {
  const text = value.trim();
  // 整数位不限长，先认出“是个数”，再分别看小数位和上限
  const match = /^(0|[1-9]\d*)(?:\.(\d+))?$/.exec(text);
  if (!match || (match[2] || '').length > 2) throw new Error('请填写金额（元），最多两位小数');
  if (BigInt(match[1]) * CENTS_PER_YUAN + BigInt((match[2] || '').padEnd(2, '0')) > BigInt(MAX_PRICE_YUAN) * CENTS_PER_YUAN)
    throw new Error('金额太大，不能超过 ' + MAX_PRICE_YUAN + ' 元');
  return legacyCents(text);
}
