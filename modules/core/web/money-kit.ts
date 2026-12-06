// 只有前端用的金额写法：币种叫法、金额的显示，经出口的 moneyKit 给各模块前端。
// 只用两端都用的金额规则（modules/core/shared/ 的 display-amount.ts、currency.ts）拼，不另算一套。
import { currencyNames, displayAmount } from '../shared/index';

/** 存的币种代码换成叫法；没登记的原样返回 */
export const currencyName = (code: string | null | undefined) =>
  code && Object.hasOwn(currencyNames, code) ? currencyNames[code] : code || '';

/** 金额：千分位、两位小数起，多余尾零去掉；空的、算不出来的写“待定”（单据流转、识别导入、助手的页面共用） */
export function amountText(value: string | number | null | undefined) {
  if (value == null || value === '') return '待定';
  try {
    return displayAmount(String(value));
  } catch {
    return '待定';
  }
}
