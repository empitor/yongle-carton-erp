/** 库存品的种类：原材料（纸板）、成品 */
const stockKindCodes = { raw: 'raw', finished: 'finished' } as const;
type StockKind = (typeof stockKindCodes)[keyof typeof stockKindCodes];

export const stockKind = {
  ...stockKindCodes,
  values: [stockKindCodes.raw, stockKindCodes.finished] as const,
  names: { raw: '原材料', finished: '成品' } satisfies Record<StockKind, string>,
};

/** 采购明细的到货进度 */
export function arrivalLineStatus(planned: number, received: number) {
  return received >= planned ? '已到齐' : received > 0 ? '部分到货' : '未到货';
}
