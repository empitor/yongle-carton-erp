import { type Rows } from '../../schema/rows.js';
import { rows } from '../../schema/rows.js';
import { z } from 'zod';
import { salesReads } from '../../../sales/server/index.js';
import { type Store } from '../../../core/server/index.js';
import { AppError, many, one } from '../../../core/server/index.js';
import { type MovementFilters, operationsForAssistant } from '../../shared/index.js';
import type { PurchaseRowView, StockItemBaseView, Supplier, SupplierView, purchaseBusinessStatuses } from '../../shared/index.js';
import { quantityString } from '../../../core/shared/index.js';
import { MovementQueries } from './movements.js';
import { assemblePurchases, purchaseHeads, purchaseScope } from './purchase-rows.js';
import { noRecords, recordScopeJson, type RecordIds } from './record-scope.js';
import { readStockDocument } from './stock-document.js';

const totalRow = z.object({ n: z.number() });
const stockTotalRow = z.object({ id: z.number(), n: z.number() });
/** 采购单的“已订货”（SQL 里由它拼，不写字面值） */
const ORDERED: (typeof purchaseBusinessStatuses)[number] = '已订货';
const stockRow = rows.stock_items.extend({
  kind: z.enum(operationsForAssistant.stockKinds),
});
type NamedStockRow = z.output<typeof stockRow> & { customer_id: number | null; customer_name: string | null };

/** 供应商：库里的一行 → 供应商档案视图；归档和采购历史在 suppliers() 里补 */
const supplierView = (r: Rows['suppliers']): Supplier => ({
  id: r.id, name: r.name, contact: r.contact, phone: r.phone, address: r.address,
  notes: r.notes, version: r.version, createdAt: r.created_at, updatedAt: r.updated_at,
});

/** 一个库存品的基本视图：库里的一行加上结余、在途（千分整数），archived 是否已归档；已安排、可用由单据流转补 */
function stockItemView(r: NamedStockRow, n: { balance: number; onOrder: number; archived: boolean }): StockItemBaseView {
  return {
    ...readStockDocument(r.document, r.id),
    id: r.id,
    name: r.name,
    kind: r.kind,
    unit: r.unit,
    productId: r.product_id,
    ...(r.customer_id !== null ? { customerId: r.customer_id } : {}),
    ...(r.customer_name !== null ? { customerName: r.customer_name } : {}),
    version: r.version,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    quantity: quantityString(n.balance),
    balanceUnits: n.balance,
    onOrderUnits: n.onOrder,
    onOrder: quantityString(n.onOrder),
    archived: n.archived,
  };
}

/** 采购库存的读取：供应商、采购单、库存品、库存流水。列表按范围批量读、批量组装，不逐条查。 */
export class OperationsRepository {
  private readonly moves: MovementQueries;
  constructor(readonly store: Store) {
    this.moves = new MovementQueries(store);
  }
  suppliers(include = false, ids?: RecordIds): SupplierView[] {
    if (noRecords(ids)) return [];
    const scope = recordScopeJson(ids);
    const history = this.purchaseHistory(ids);
    const archived = this.store.archivedIds('suppliers');
    const found = scope === null
      ? many(this.store.db, rows.suppliers, 'SELECT * FROM suppliers ORDER BY id DESC')
      : many(this.store.db, rows.suppliers, 'SELECT * FROM suppliers WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id DESC', scope);
    return found
      .filter((r) => include || !archived.has(r.id))
      .map((r) => ({
        ...supplierView(r),
        archived: archived.has(r.id),
        purchaseHistory: history.get(r.id) || [],
      }));
  }
  /** 这几家供应商的采购历史（归档的采购单也算），按供应商分组；到货进度按采购明细的已到货缓存算 */
  private purchaseHistory(supplierIds: RecordIds) {
    const history = new Map<number, SupplierView['purchaseHistory']>();
    for (const p of this.purchases(true, undefined, supplierIds)) {
      const group = history.get(p.supplierId) || [];
      group.push({
        id: p.id,
        number: p.number,
        orderDate: p.orderDate,
        status: p.status,
        businessStatus: p.businessStatus,
        arrivalProgress: p.arrivalProgress,
      });
      history.set(p.supplierId, group);
    }
    return history;
  }
  /** 只需要确认供应商或取名称时不必加载全部采购历史。 */
  supplierName(id: number, include = false): string | undefined {
    if (!include && this.store.archived('suppliers', id)) return undefined;
    return one(this.store.db, rows.suppliers.pick({ name: true }), 'SELECT name FROM suppliers WHERE id=?', id)?.name;
  }
  /**
   * 采购单的基本视图：单头、明细、已到货和到货进度，不读单据流转的表。
   * receivedOf：按这批采购单的编号给出每条明细的已到货（千分整数，单据流转按有效到货单现算的）；不给时取明细的缓存列
   * received_units（单据流转按有效到货单、退货维护，见 modules/flow/server/receipt-events.ts 的 syncReceivedUnits）。
   * 到货记录、到货金额由 stock-views.ts 按单据事实补。主记录、明细均按同一范围批量组装。
   */
  purchases(
    include = false,
    ids?: RecordIds,
    supplierIds?: RecordIds,
    receivedOf?: (purchaseIds: number[]) => ReadonlyMap<number, number>,
  ): PurchaseRowView[] {
    if (noRecords(ids)) return [];
    const scope = purchaseScope(ids, supplierIds),
      { heads, archived } = purchaseHeads(this.store, scope, include);
    return assemblePurchases(this.store, { heads, scope, archived, received: receivedOf?.(heads.map((h) => h.id)) });
  }
  private productStockIdentity(productId: number) {
    return one(this.store.db, rows.stock_items.pick({ id: true, name: true }), 'SELECT id,name FROM stock_items WHERE product_id=?', productId);
  }
  /** 这个产品的成品库存（一个产品只有一个，归档的也算），没有是 null */
  productStock(productId: number) {
    const row = this.productStockIdentity(productId);
    return row ? { id: row.id, name: row.name, archived: this.store.archived('stock_items', row.id) } : null;
  }
  /** 助手按产品查批次时，只查库存品编号。 */
  finishedStockOfProduct(productId: number): number {
    const row = this.productStockIdentity(productId);
    if (!row) throw new AppError('这个产品还没有成品库存，没有批次。', 404);
    return row.id;
  }
  /** 一个库存品现在的结余（千分整数），由流水合计 */
  balance(id: number) {
    const row = one(this.store.db, totalRow, 'SELECT COALESCE(SUM(delta_units),0) AS n FROM stock_movements WHERE item_id=?', id);
    // 合计的查询总有一行
    if (!row) throw new Error('合计库存流水的查询没有返回行');
    return row.n;
  }
  /** 在途：已订货采购尚未到齐的数量。 */
  private onOrderUnits(ids: RecordIds) {
    const scope = recordScopeJson(ids);
    return new Map(
      many(
        this.store.db,
        stockTotalRow,
        `SELECT l.stock_item_id AS id,SUM(MAX(0,l.quantity_units-l.received_units)) AS n
          FROM purchase_lines l JOIN purchases p ON p.id=l.purchase_id
          WHERE p.status=? AND l.stock_item_id IS NOT NULL AND p.id NOT IN (SELECT value FROM json_each(?))
            AND (? IS NULL OR l.stock_item_id IN (SELECT value FROM json_each(?))) GROUP BY l.stock_item_id`,
        ORDERED, JSON.stringify([...this.store.archivedIds('purchases')]), scope, scope,
      ).map((r) => [r.id, r.n]),
    );
  }
  /** 库存品的基本视图（结余、在途）；已安排、可用由 stock-views.ts 按单据事实补 */
  items(include = false, ids?: RecordIds): StockItemBaseView[] {
    if (noRecords(ids)) return [];
    const scope = recordScopeJson(ids);
    const archived = this.store.archivedIds('stock_items');
    const balanceRows = scope === null
      ? many(this.store.db, stockTotalRow, 'SELECT item_id AS id,SUM(delta_units) AS n FROM stock_movements GROUP BY item_id')
      : many(this.store.db, stockTotalRow, 'SELECT item_id AS id,SUM(delta_units) AS n FROM stock_movements WHERE item_id IN (SELECT value FROM json_each(?)) GROUP BY item_id', scope);
    const balances = new Map(balanceRows.map((r) => [r.id, r.n])),
      onOrder = this.onOrderUnits(ids);
    const found = scope === null
      ? many(this.store.db, stockRow, 'SELECT * FROM stock_items ORDER BY id DESC')
      : many(this.store.db, stockRow, 'SELECT * FROM stock_items WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id DESC', scope);
    const active = found.filter((r) => include || !archived.has(r.id));
    const owners = salesReads.productOwners(this.store, [...new Set(active.flatMap((r) => r.product_id === null ? [] : [r.product_id]))]);
    const customers = salesReads.customerNames(this.store.db, [...new Set([...owners.values()].filter((id) => id !== null))]);
    return active
      .map((r) => {
        const customer_id = r.product_id === null ? null : owners.get(r.product_id) ?? null;
        return { ...r, customer_id, customer_name: customer_id === null ? null : customers.get(customer_id) ?? null };
      })
      .map((r) =>
        stockItemView(r, {
          balance: balances.get(r.id) || 0,
          onOrder: onOrder.get(r.id) || 0,
          archived: archived.has(r.id),
        }),
      );
  }
  // 库存流水的查询在 movements.ts，这里保留原来的调用方式
  movements(query: MovementFilters = {}, page?: { offset?: number; limit?: number }) {
    return this.moves.movements(query, page);
  }
  movementPage(query: MovementFilters, page: number, pageSize: number) {
    return this.moves.movementPage(query, page, pageSize);
  }
  movementCount(query: MovementFilters = {}, extra: { inbound?: boolean; sourceKinds?: readonly string[] } = {}) {
    return this.moves.movementCount(query, extra);
  }
  movementItemIds(query: MovementFilters = {}) {
    return this.moves.movementItemIds(query);
  }
  movementRevisions(movementId: string) {
    return this.moves.movementRevisions(movementId);
  }
}
