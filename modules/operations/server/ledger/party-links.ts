import { z } from 'zod';
import type { Store } from '../../../core/server/index.js';
import { many } from '../../../core/server/index.js';
import { salesForOperations } from '../../../sales/server/index.js';

/**
 * 库存品和往来单位的关联，库存列表按客户、供应商筛选用（页面和助手同一套）。
 * 原材料看从这个供应商采购过的；成品看产品所属客户。
 */
const idRow = z.object({ id: z.number() });

/** 库存品按往来单位筛时和这个供应商或客户有关的库存品 id；没有筛选条件时返回 null。 */
export function stockIdsOfParty(
  store: Store,
  party: { supplierId?: number | null; customerId?: number | null },
): Set<number> | null {
  if (party.supplierId)
    return new Set(many(
      store.db, idRow,
      'SELECT DISTINCT l.stock_item_id AS id FROM purchase_lines l JOIN purchases p ON p.id=l.purchase_id WHERE p.supplier_id=? AND l.stock_item_id IS NOT NULL',
      party.supplierId,
    ).map((r) => r.id));
  if (party.customerId)
    return new Set(many(
      store.db, idRow,
      'SELECT id FROM stock_items WHERE product_id IN (SELECT value FROM json_each(?))',
      JSON.stringify(salesForOperations.productIdsForCustomer(store, party.customerId)),
    ).map((r) => r.id));
  return null;
}
