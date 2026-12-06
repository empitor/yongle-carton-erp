import { currencyNames, priceBasisNames } from '../../core/shared/index.js';
import { salesSharedForOperations } from '../../sales/shared/index.js';
import { stockKind } from './stock-kinds.js';

/**
 * 存的是代码的几个字段：显示的字。修改历史、助手卡片、数据管理的下拉都用这一张；每种叫法写在选项的值旁边
 * （种类 stock-kinds.ts、尺寸单位 product-details.ts、计价方式 units.ts、金额结算 domain.ts、币种 currency.ts）
 */
export const codeNames: Record<string, Readonly<Record<string, string>>> = {
  kind: stockKind.names,
  dimensionUnit: salesSharedForOperations.dimensionUnitNames,
  priceBasis: priceBasisNames,
  roundingPolicy: salesSharedForOperations.roundingPolicyLabels,
  currency: currencyNames,
};
