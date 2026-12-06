import { z } from 'zod';
import { salesForOperations } from '../../sales/server/index.js';
import { RAW_UNIT, UNITS_PER_QUANTITY, quantityUnits, quantityString, today } from '../../core/shared/index.js';
import type { Actor, Store } from '../../core/server/index.js';
import { AppError, inSavepoint, onceByRequest, operationRequest, audit, isSuperMode, requirePermission } from '../../core/server/index.js';
import { operationsSharedForAdmin, movementSource, purchaseStatusRules, purchaseViewSchema, stockItemViewSchema } from '../shared/index.js';
import type { StockItemBaseView } from './sockets/base-views.js';
import { MAX_STOCK_UNITS } from './ledger/ledger.js';
import { recordStatusActionNames, recordStatusInputSchema, type RecordStatusAction } from '../../sales/shared/index.js';
import type { OrderBatchService } from './batches/batches.js';
import { insertMovement, touchStockItems } from './ledger/ledger.js';
import type { OperationsRepository } from './ledger/repository.js';
import { businessActor } from './ledger/write-base.js';
import { PurchaseWriter, type PurchaseSaveOptions } from './purchases/purchase-save.js';
import { requireFlowHooks, type FlowOperationsHooks } from './registry.js';
import type { StockItems } from './stock/stock-items.js';
import type { StockViews } from './stock-views.js';

/** 同一请求号重发时按采购单的完整结构读回上次的状态动作结果。 */
const PURCHASE_STATUS_REQUEST = 'purchase-status';
/** 手工出入库的结果：流水号和出入库以后的库存品；同一请求号重发时按这份结构读回上次的结果 */
const movedResult = z.object({ movementId: z.string(), item: stockItemViewSchema });

export class StockEntries {
  private readonly writer: PurchaseWriter;
  constructor(
    private readonly store: Store,
    private readonly repo: OperationsRepository,
    private readonly stock: StockItems,
    private readonly views: StockViews,
    private readonly batches: OrderBatchService,
  ) {
    this.writer = new PurchaseWriter(store, repo);
  }
  /** 改已有采购单时采购库存要的单据事实和连带（读不到这张采购单时交给采购库存按原来的说法报） */
  private purchaseEdit(id: number, hooks: FlowOperationsHooks) {
    const current = this.views.purchases(true, id)[0],
      batchId = this.batches.batchIdOf(id);
    return {
      id,
      receivedUnits: new Map(current?.lines.map((l) => [l.id, l.receivedUnits]) ?? []),
      hasReceipts: !!current?.receipts.length,
      referenced: hooks.purchaseReferenced(this.store, id),
      batchHasArrivals: batchId !== null && hooks.batchHasArrivals(this.store, batchId),
      detachLines: (lineIds: number[], actor: Actor) => hooks.detachPurchaseLines(this.store, lineIds, actor),
    };
  }
  /**
   * 保存采购单（新建或整张改）。改成已订货自动建订货单、已有到货的锁明细、本机管理员改明细时解除到货关联，
   * 规则都在采购库存的保存里；回完整采购单。
   */
  savePurchase(raw: unknown, who: Actor | null | undefined, id?: number, options: PurchaseSaveOptions = {}) {
    return inSavepoint(this.store.db, () => {
      const hooks = requireFlowHooks();
      const edit = id === undefined ? undefined : this.purchaseEdit(id, hooks);
      const saved = this.writer.savePurchase(raw, who, edit, options);
      return this.views.purchases(true, saved.id)[0];
    });
  }
  /**
   * 采购单的状态动作：改成待到货、退回待订货、取消采购单、恢复（POST /api/purchases/:id/<动作>）。
   * 和单据的取消一样：要业务编辑权限、核对读到时的版本、同一请求号重试原样返回、写审计；取消必填原因，记在审计里。
   * 保存走和整张保存同一个 savePurchase：已有到货不能退回待订货、全部到货不能取消、改成已订货自动建订货单，规则都在那条路上。
   */
  changePurchaseStatus(id: number, action: RecordStatusAction, raw: unknown, who: Actor | null | undefined) {
    const actor = requirePermission(who, 'business:edit'),
      v = recordStatusInputSchema.parse(raw),
      rule = purchaseStatusRules[action],
      request = operationRequest(PURCHASE_STATUS_REQUEST, v.requestId, actor, { id, action, ...v });
    if (action === 'cancel' && !v.reason) throw new AppError('请填写取消原因。');
    return onceByRequest(this.store, request, () => {
      const before = this.views.purchases(false, id)[0];
      if (!before) throw new AppError('采购单不存在或已归档。', 404);
      if (before.version !== v.expectedVersion) throw new AppError('采购单已被修改，请刷新后再操作。', 409);
      if (!rule.from.includes(before.baseStatus))
        throw new AppError('采购单现在是“' + before.status + '”，不能' + recordStatusActionNames[action] + '。', 409);
      // 恢复：已经到过货的回到已订货（到了的货还在），没到过的回到待订货
      const to = action === 'reinstate' && before.receipts.length ? '已订货' : rule.to;
      return this.savePurchase({ ...before, status: to, version: before.version }, actor, id, {
        statusAction: { action, reason: v.reason },
      });
    }, purchaseViewSchema);
  }
  /** 保存库存品（新建或改）；改已有的先算被单据引用没有，本机管理员改了让已有单据跟着对齐；回完整库存品 */
  saveItem(raw: unknown, who: Actor | null | undefined, id?: number) {
    return inSavepoint(this.store.db, () => {
      const hooks = requireFlowHooks();
      const edit = id === undefined ? undefined : this.itemEdit(id, hooks);
      const saved = this.stock.saveItem(raw, who, edit);
      return this.views.items(true, saved.id)[0];
    });
  }
  /** 改已有库存品时采购库存要的单据事实和连带 */
  private itemEdit(id: number, hooks: FlowOperationsHooks) {
    return {
      id,
      referenced: hooks.referencedStock(this.store, [id]).has(id),
      alignStock: (before: StockItemBaseView, after: StockItemBaseView, actor: Actor) => hooks.alignStock(this.store, before, after, actor),
    };
  }
  /**
   * 手工入库、出库、盘点（POST /api/warehouse/items/:id/move）：同一请求号重发原样返回上次的结果；
   * 核对并记流水，回流水号和出入库以后的完整库存品。
   */
  move(id: number, raw: unknown, who: Actor | null | undefined) {
    const actor = requirePermission(who, 'business:edit'),
      v = operationsSharedForAdmin.movementSchema.parse(raw);
    return onceByRequest(this.store, operationRequest('movement', v.requestId, actor, { id, ...v }), () => {
      requireFlowHooks();
      const movementId = this.writeMovement(id, v, actor);
      return { movementId, item: this.views.items(true, id)[0] };
    }, movedResult);
  }

  /**
   * 记一笔库存流水并更新库存品版本号、写审计（手工出入库用）。写流水本身在 ledger.ts。
   * 余额不能为负，超出可保存范围也拒绝。调用方负责外层事务。
   */
  private recordMovement(
    item: { id: number },
    delta: number,
    actor: Actor,
    source: { action: string; kind: string; orderId?: number | null; date: string; notes: string },
  ) {
    const before = this.repo.balance(item.id),
      after = before + delta;
    if (after < 0) throw new AppError('库存不足，不能出库为负数。', 409);
    if (!Number.isSafeInteger(after) || after > MAX_STOCK_UNITS)
      throw new AppError('库存数量超过可保存范围。');
    const id = insertMovement(this.store, {
      stockId: item.id,
      action: source.action,
      delta,
      before,
      after,
      sourceKind: source.kind,
      sourceId: null,
      purchaseLineId: null,
      orderId: source.orderId || null,
      date: source.date,
      notes: source.notes,
      actor,
    });
    touchStockItems(this.store, [item.id]);
    audit(this.store, actor, {
      action: source.action,
      entity: 'stock_items',
      id: item.id,
      document: {
        movementId: id,
        source,
        before: quantityString(before),
        after: quantityString(after),
        deltaUnits: delta,
      },
    });
    return id;
  }
  /** 手工入库、出库、盘点：核对库存品、版本、关联订单、数量和日期，再记流水。 */
  private writeMovement(id: number, v: z.output<typeof operationsSharedForAdmin.movementSchema>, who: Actor | null | undefined) {
    const actor = businessActor(who);
    const item = this.repo.items(false, id)[0];
    if (!item) throw new AppError('库存品不存在或已归档。', 404);
    if (item.version !== v.expectedVersion)
      throw new AppError('库存已变化，请刷新数量后重新确认。', 409);
    if (v.customerOrderId && !salesForOperations.records(this.store).order(v.customerOrderId, isSuperMode(actor)))
      throw new AppError('关联订单不存在或已归档。');
    const qty = quantityUnits(v.quantity);
    if (v.action !== 'adjust' && qty <= 0) throw new AppError('出入库数量必须大于零。');
    if (v.date > today()) throw new AppError('业务日期不能晚于今天。');
    if (item.unit === RAW_UNIT && qty % UNITS_PER_QUANTITY) throw new AppError('纸板库存按整张登记，不能填写小数张。');
    const before = this.repo.balance(id),
      delta = v.action === 'adjust' ? qty - before : v.action === 'out' ? -qty : qty;
    return this.recordMovement(item, delta, actor, {
      action: v.action,
      kind: movementSource.manual,
      date: v.date,
      notes: v.notes,
      orderId: v.customerOrderId,
    });
  }
}
