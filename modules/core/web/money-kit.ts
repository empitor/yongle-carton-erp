// 只有前端用的金额写法：币种叫法、明细单价的显示、预估成本元和分互换、税率输入的步长。
// 定义在共用层（../shared/currency.ts、precision.ts、tax-rate.ts，和两端都用的金额规则同一套），经出口的 moneyKit 一个名字给各模块前端。
export { currencyName } from '../shared/currency';
export { costCents, costYuan, linePrice } from '../shared/precision';
export { TAX_PERCENT_STEP } from '../shared/tax-rate';
