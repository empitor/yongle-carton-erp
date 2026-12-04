import { finishedUnit, rawUnit } from '../../core/shared/index.js';

/** 库存品的种类：原材料（纸板）、成品 */
const stockKindCodes = { raw: 'raw', finished: 'finished' } as const;
type StockKind = (typeof stockKindCodes)[keyof typeof stockKindCodes];

export const stockKind = {
  ...stockKindCodes,
  values: [stockKindCodes.raw, stockKindCodes.finished] as const,
  names: { raw: '原材料', finished: '成品' } satisfies Record<StockKind, string>,
};

/** 库存品的数量单位：原材料是“张”，成品是“只”（写法见 modules/core/shared/units.ts） */
export function stockUnit(kind: string, unit: unknown): string {
  return kind === stockKind.raw ? rawUnit(unit) : finishedUnit(unit);
}

/** 采购明细的到货进度 */
export function arrivalLineStatus(planned: number, received: number) {
  return received >= planned ? '已到齐' : received > 0 ? '部分到货' : '未到货';
}
