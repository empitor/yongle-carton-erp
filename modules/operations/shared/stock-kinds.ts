import { finishedUnit, rawUnit } from '../../core/shared/index.js';

/** 库存品的种类：原材料（纸板）、成品 */
export const stockKinds = ['raw', 'finished'] as const;
export type StockKind = (typeof stockKinds)[number];

/** 库存品的数量单位：原材料是“张”，成品是“只”（写法见 modules/core/shared/units.ts） */
export function stockUnit(kind: 'raw' | 'finished' | string, unit: unknown): string {
  return kind === 'raw' ? rawUnit(unit) : finishedUnit(unit);
}

/** 采购明细的到货进度 */
export function arrivalLineStatus(planned: number, received: number) {
  return received >= planned ? '已到齐' : received > 0 ? '部分到货' : '未到货';
}
