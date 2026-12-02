import type { PurchaseView, StockItemView, SupplierView } from '../shared/index.js';

export type RecordRowOf = {
  suppliers: SupplierView;
  purchases: PurchaseView;
  stock_items: StockItemView;
};

/**
 * 成品库存的规格说明是“尺寸 / 材质 / 楞型 / 加工要求”拼成的（modules/sales/shared/specification.ts 的 specification），
 * 材质、楞型另外再写时会重复。这里判断某个值是不是已经是规格说明里的一段；
 * specWithoutMaterial 去掉规格说明里和材质、楞型一样的段，给有单独“材质 / 楞型”一栏的列表用。
 */
export const specParts = (row: { specification?: string | null }) =>
  String(row.specification ?? '')
    .split(' / ')
    .map((p) => p.trim())
    .filter(Boolean);
export function specWithoutMaterial(row: {
  specification?: string | null;
  material?: string | null;
  flute?: string | null;
}) {
  const drop = [row.material, row.flute].map((v) => String(v ?? '').trim()).filter(Boolean);
  return specParts(row)
    .filter((p) => !drop.includes(p))
    .join(' / ');
}
