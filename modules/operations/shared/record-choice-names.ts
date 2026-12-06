import { currencyNames, priceBasisNames } from '../../core/shared/index.js';
import { salesSharedForOperations } from '../../sales/shared/index.js';
import { stockKind } from './stock-kinds.js';

/**
 * 存的是代码的几个字段：显示的字。每种叫法写在选项的值旁边（种类 stock-kinds.ts、尺寸单位 product-details.ts、
 * 金额结算 domain.ts，计价方式、币种在基础）
 */
const codeTables: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  kind: stockKind.names,
  dimensionUnit: salesSharedForOperations.dimensionUnitNames,
  roundingPolicy: salesSharedForOperations.roundingPolicyLabels,
  priceBasis: priceBasisNames,
  currency: currencyNames,
};
const tableOf = (field: string) => (Object.hasOwn(codeTables, field) ? codeTables[field] : undefined);

/** 存代码的字段怎么显示：修改历史、数据管理的下拉都经它读同一张表 */
export const recordCodes = {
  /** 这个字段能存的代码；不是存代码的字段回 undefined */
  codesOf: (field: string) => {
    const table = tableOf(field);
    return table && Object.keys(table);
  },
  /** 这个字段存的代码显示的字；不是存代码的字段回 undefined，代码不在表里回 null */
  nameOf: (field: string, code: string) => {
    const table = tableOf(field);
    return table && (Object.hasOwn(table, code) ? table[code] : null);
  },
};
