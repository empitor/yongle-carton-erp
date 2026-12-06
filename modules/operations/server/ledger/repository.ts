import { type Rows } from '../../schema/rows.js';
import { rows } from '../../schema/rows.js';
import { z } from 'zod';
import { salesForOperations } from '../../../sales/server/index.js';
import { type Store } from '../../../core/server/index.js';
import { AppError, many, one, storedData } from '../../../core/server/index.js';
import {
  type MovementFilters, type PurchaseRowView, type Supplier,
  type SupplierView, type purchaseBusinessStatuses, stockKind,
} from '../../shared/index.js';
import type { StockItemBaseView } from '../sockets/base-views.js';
import { quantityString } from '../../../core/shared/index.js';
import { MovementQueries, type MovementSlice } from './movements.js';
import { assemblePurchases, purchaseHeads, purchaseScope } from './purchase-rows.js';
import { noRecords, recordScopeJson, type RecordIds } from './record-scope.js';
import { listedStockItem, readStockDocument } from './stock-document.js';

const totalRow = z.object({ n: z.number() });
const stockTotalRow = z.object({ id: z.number(), n: z.number() });
const openLineRow = stockTotalRow.extend({ purchaseId: z.number() });
/** 采购单的“已订货”（SQL 里由它拼，不写字面值） */
const ORDERED: (typeof purchaseBusinessStatuses)[number] = '已订货';
const stockRow = rows.stock_items.extend({
  kind: z.enum(stockKind.values),
});
type NamedStockRow = z.output<typeof stockRow> & { customer_id: number | null; customer_name: string | null };

/** 供应商：库里的一行 → 供应商档案视图；归档和有没有采购单在 suppliers() 里补 */
const supplierView = (r: Rows['suppliers']): Supplier => ({
  id: r.id, name: r.name, contact: r.contact, phone: r.phone, address: r.address,
  notes: r.notes, version: r.version, createdAt: r.created_at, updatedAt: r.updated_at,
});

/**
 * 一个库存品的基本视图：库里的一行（document 是读好的内容）加上结余、在途（千分整数），archived 是否已归档；
 * 已安排、可用由单据流转补
 */
function stockItemView(
  r: NamedStockRow,
  document: ReturnType<typeof readStockDocument>,
  n: { balance: number; onOrder: number; archived: boolean },
): StockItemBaseView {
  return {
    ...document,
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
    const archived = this.store.archivedIds('suppliers');
    // 有过采购单的供应商（归档的采购单也算）：走 purchases_supplier 索引，不读采购单本身
    const purchased = new Set(
      many(this.store.db, rows.purchases.pick({ supplier_id: true }), 'SELECT DISTINCT supplier_id FROM purchases').map((r) => r.supplier_id),
    );
    const found = scope === null
      ? many(this.store.db, rows.suppliers, 'SELECT * FROM suppliers ORDER BY id DESC')
      : many(this.store.db, rows.suppliers, 'SELECT * FROM suppliers WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id DESC', scope);
    return found
      .filter((r) => include || !archived.has(r.id))
      .map((r) => ({ ...supplierView(r), archived: archived.has(r.id), hasPurchases: purchased.has(r.id) }));
  }
  /** 这家供应商的采购单（include 时归档的也算，新的在前）：只带单号、日期和状态，到货进度按采购明细的已到货缓存算 */
  supplierPurchases(supplierId: number, include: boolean) {
    return this.purchases(include, undefined, [supplierId]).map((p) => ({
      id: p.id,
      number: p.number,
      orderDate: p.orderDate,
      status: p.status,
      businessStatus: p.businessStatus,
      arrivalProgress: p.arrivalProgress,
    }));
  }
  /** 只需要确认供应商或取名称时不必加载全部采购历史。 */
  supplierName(id: number, include = false): string | undefined {
    if (!include && this.store.archived('suppliers', id)) return undefined;
    return one(this.store.db, rows.suppliers.pick({ name: true }), 'SELECT name FROM suppliers WHERE id=?', id)?.name;
  }
  /**
   * 采购单的基本视图：单头、明细、已到货和到货进度，不读单据流转的表。
   * receivedOf：按这批采购单的编号给出每条明细的已到货（千分整数，单据流转按有效到货单现算的）；不给时取明细的缓存列
   * received_units（单据流转按有效到货单、退货维护，见 modules/flow/server/rules/receipt-events.ts 的 syncReceivedUnits）。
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
  /**
   * 在途：已订货、没归档的采购明细还没到齐的数量。给了库存品就按库存品编号走索引等值查（写成“没给就不限”会让索引退成整段扫），
   * 只看还没到齐的行；归档只查读到的这几张采购单（archivedAmong），不把全部归档采购单的编号读出来。
   */
  private onOrderUnits(ids: RecordIds) {
    const scope = recordScopeJson(ids);
    const open = `SELECT l.purchase_id AS purchaseId,l.stock_item_id AS id,SUM(l.quantity_units-l.received_units) AS n
      FROM purchase_lines l JOIN purchases p ON p.id=l.purchase_id
      WHERE l.received_units<l.quantity_units AND p.status=?`;
    const byItem = ' GROUP BY l.purchase_id,l.stock_item_id';
    const found = scope === null
      ? many(this.store.db, openLineRow, open + ' AND l.stock_item_id IS NOT NULL' + byItem, ORDERED)
      : many(this.store.db, openLineRow, open + ' AND l.stock_item_id IN (SELECT value FROM json_each(?))' + byItem, ORDERED, scope);
    const archived = this.store.archivedAmong('purchases', [...new Set(found.map((r) => r.purchaseId))]);
    const units = new Map<number, number>();
    for (const r of found.filter((r) => !archived.has(r.purchaseId))) units.set(r.id, (units.get(r.id) || 0) + r.n);
    return units;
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
    const owners = salesForOperations.productOwners(this.store, [...new Set(active.flatMap((r) => r.product_id === null ? [] : [r.product_id]))]);
    const customers = salesForOperations.customerNames(this.store.db, [...new Set([...owners.values()].filter((id) => id !== null))]);
    return active
      .map((r) => {
        const customer_id = r.product_id === null ? null : owners.get(r.product_id) ?? null;
        return { ...r, customer_id, customer_name: customer_id === null ? null : customers.get(customer_id) ?? null };
      })
      .flatMap((r) => {
        // 内容读不出来的：只给人看的列表、汇总里（core 的 storedData.skipUnreadable 包住的）不列，别处照常报错
        const document = storedData.readListed(this.store.db, listedStockItem(r), () => readStockDocument(r.document, r.id));
        if (!document) return [];
        return [stockItemView(r, document, { balance: balances.get(r.id) || 0, onOrder: onOrder.get(r.id) || 0, archived: archived.has(r.id) })];
      });
  }
  // 库存流水的查询在 movements.ts，这里保留原来的调用方式
  movements(query: MovementFilters = {}, page?: MovementSlice) {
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
