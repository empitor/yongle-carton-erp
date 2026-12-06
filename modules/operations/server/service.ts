import type { Store } from '../../core/server/index.js';
import type { Actor } from '../../core/server/index.js';
import { audit, inSavepoint } from '../../core/server/index.js';
import type { OrderBatchBaseView } from '../shared/operations-views.js';
import { supplierSchema, type MovementFilters, type OrderBatchView, type PurchaseView, type StockBatchesResponse, type StockItemView } from '../shared/index.js';
import { type RecordStatusAction } from '../../sales/shared/index.js';
import { OperationsRepository } from './ledger/repository.js';
import type { RecordIds } from './ledger/record-scope.js';
import { StockItems, type RawItem } from './stock/stock-items.js';
import type { PurchaseSaveOptions } from './purchases/purchase-save.js';
import { OrderBatchService as OrderBatches } from './batches/batches.js';
import { completeExport, type BatchExport } from './batches/complete-export.js';
import { requireFlowHooks, type FlowOperationsHooks, type ReceiveResult } from './registry.js';
import { StockEntries } from './stock-entries.js';
import { StockViews } from './stock-views.js';
import { stockItemBatches } from './stock/stock-batches.js';
import { businessActor, priorRecord } from './ledger/write-base.js';

/** 采购库存的读写入口。需要单据事实时才取登记钩子。 */
export class OperationsService {
  private readonly repo: OperationsRepository;
  private readonly stock: StockItems;
  private readonly batches: OrderBatches;
  private readonly entries: StockEntries;
  readonly views: StockViews;

  constructor(readonly store: Store) {
    this.repo = new OperationsRepository(store);
    this.stock = new StockItems(store, this.repo);
    this.batches = new OrderBatches(store);
    this.views = new StockViews(store, this.repo, this.stock, this.batches);
    this.entries = new StockEntries(store, this.repo, this.stock, this.views, this.batches);
  }
  // 读：基本视图（repository.ts），列表按范围批量读
  suppliers(include = false, ids?: RecordIds) {
    return this.repo.suppliers(include, ids);
  }
  supplierPurchases(supplierId: number, include: boolean) {
    return this.repo.supplierPurchases(supplierId, include);
  }
  supplierName(id: number, include = false) {
    return this.repo.supplierName(id, include);
  }
  /** 采购单的基本视图；receivedOf 给了按它取每行已到货（单据流转现算的），不给读明细的缓存列 */
  purchases(include = false, ids?: RecordIds, supplierIds?: RecordIds, receivedOf?: (purchaseIds: number[]) => ReadonlyMap<number, number>) {
    return this.repo.purchases(include, ids, supplierIds, receivedOf);
  }
  items(include = false, ids?: RecordIds) {
    return this.repo.items(include, ids);
  }
  balance(id: number) {
    return this.repo.balance(id);
  }
  productStock(productId: number) {
    return this.repo.productStock(productId);
  }
  movements(query: MovementFilters = {}, page?: { offset?: number; limit?: number }) {
    return this.repo.movements(query, page);
  }
  movementPage(query: MovementFilters, page: number, pageSize: number) {
    return this.repo.movementPage(query, page, pageSize);
  }
  movementCount(query: MovementFilters = {}, extra: { inbound?: boolean; sourceKinds?: readonly string[] } = {}) {
    return this.repo.movementCount(query, extra);
  }
  movementItemIds(query: MovementFilters = {}) {
    return this.repo.movementItemIds(query);
  }
  movementRevisions(movementId: string) {
    return this.repo.movementRevisions(movementId);
  }
  saveSupplier(raw: unknown, who: Actor | null | undefined, id?: number) {
    const actor = businessActor(who),
      v = supplierSchema.parse(raw);
    return inSavepoint(this.store.db, () => {
      const before = id ? priorRecord((all) => this.repo.suppliers(all, id)[0], raw, actor) : null;
      const now = new Date().toISOString();
      let savedId: number;
      if (id) {
        this.store.db
          .prepare(
            'UPDATE suppliers SET name=?,contact=?,phone=?,address=?,notes=?,updated_at=?,version=version+1 WHERE id=?',
          )
          .run(v.name, v.contact, v.phone, v.address, v.notes, now, id);
        savedId = id;
      } else
        // 编号由数据库分配（AUTOINCREMENT，删掉的也不复用）
        savedId = Number(
          this.store.db
            .prepare('INSERT INTO suppliers(name,contact,phone,address,notes,version,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?)')
            .run(v.name, v.contact, v.phone, v.address, v.notes, now, now).lastInsertRowid,
        );
      const after = this.repo.suppliers(true, savedId)[0];
      audit(this.store, actor, {
        action: before ? 'update' : 'create',
        entity: 'suppliers',
        id: savedId,
        document: { before, after },
      });
      return after;
    });
  }
  saveItem(raw: unknown, who: Actor | null | undefined, id?: number): StockItemView {
    return this.entries.saveItem(raw, who, id);
  }
  finishedStockFor(productId: number, who: Actor | null | undefined, expected?: number | null, document?: string) {
    return this.stock.finishedStockFor(productId, who, expected, document);
  }
  rawStockFor(item: RawItem, who: Actor | null | undefined, document?: string) {
    return this.stock.rawStockFor(item, who, document);
  }
  rawStockMatch(item: RawItem) {
    return this.stock.rawStockMatch(item);
  }
  savePurchase(raw: unknown, who: Actor | null | undefined, id?: number, options: PurchaseSaveOptions = {}): PurchaseView {
    return this.entries.savePurchase(raw, who, id, options);
  }
  changePurchaseStatus(id: number, action: RecordStatusAction, raw: unknown, who: Actor | null | undefined): PurchaseView {
    return this.entries.changePurchaseStatus(id, action, raw, who);
  }
  move(id: number, raw: unknown, who: Actor | null | undefined): { movementId: string; item: StockItemView } {
    return this.entries.move(id, raw, who);
  }
  ensureBatchFor(purchaseId: number, who: Actor | null | undefined): OrderBatchView {
    requireFlowHooks();
    return inSavepoint(this.store.db, () => this.views.batch(this.batches.ensureFor(purchaseId, who).id));
  }
  saveBatchSchedule(id: number, raw: unknown, who: Actor | null | undefined): OrderBatchView {
    requireFlowHooks();
    return inSavepoint(this.store.db, () => this.views.batch(this.batches.saveSchedule(id, raw, who).id));
  }
  registerArrival(
    target: Parameters<FlowOperationsHooks['registerArrival']>[1],
    raw: unknown,
    who: Actor | null | undefined,
  ): ReceiveResult {
    return requireFlowHooks().registerArrival(this.store, target, raw, who);
  }
  stockItemBatches(stockId: number, options: { allDepleted?: boolean } = {}): StockBatchesResponse {
    return stockItemBatches(this.store, stockId, options);
  }
  finishedStockOfProduct(productId: number): number {
    return this.repo.finishedStockOfProduct(productId);
  }
}

/** 订货批次服务；导出交付共用采购库存的采购单写入。 */
export class OrderBatchService extends OrderBatches {
  completeExport(input: BatchExport, actor: Actor | null | undefined): OrderBatchBaseView {
    const ops = new OperationsService(this.store);
    return completeExport(this, input, actor, {
      read: (ids) => ops.views.purchases(true, ids),
      order: (record, actor) => {
        ops.savePurchase({ ...record, status: '已订货', version: record.version }, actor, record.id, { skipBatch: true });
      },
    });
  }
}
