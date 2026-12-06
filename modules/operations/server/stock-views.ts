import { z } from 'zod';
import { many, storedData, type Store } from '../../core/server/index.js';
import { isFlowMovementSource } from './stock/flow-source.js';
import type { MovementBaseView, MovementFilters, MovementView, OrderBatchView, PurchaseView, StockItemView } from '../shared/index.js';
import type { OrderBatchBaseView, StockItemBaseView } from '../shared/operations-views.js';
import { quantityString } from '../../core/shared/index.js';
import { rows } from '../schema/rows.js';
import { readBatchSchedule } from './batches/batch-schedule.js';
import type { OrderBatchService } from './batches/batches.js';
import { readPurchaseLineDocument } from './ledger/ledger.js';
import { purchaseListRows, skippedPurchaseIds } from './ledger/purchase-rows.js';
import type { OperationsRepository } from './ledger/repository.js';
import type { RecordIds } from './ledger/record-scope.js';
import type { MovementSlice } from './ledger/movements.js';
import { readStockDocument, skippedStockIds } from './ledger/stock-document.js';
import { requireFlowHooks, type FlowOperationsHooks } from './registry.js';
import type { StockItems } from './stock/stock-items.js';

/*
 * 采购单、库存品、订货单、流水的完整视图：采购库存的基本视图加上单据的事实（由 registry.ts 的登记钩子提供）。
 * 接口的回答（router.ts）、业务总览、助手、数据管理、单据导出要带单据内容的都读这里。
 * 补进去的栏目按原来回答的顺序插（库存品的已安排在结余和在途之间、订货单的到货单在行和进度之间、流水的单号在订单号和修订次数之间），
 * 接口回答的栏目顺序不变。
 */

/** 库存品补上已安排、可用（可用量只用于提示，可能因还没核对的单据超排而为负；实际扣减仍在确认时校验） */
function withReserved(item: StockItemBaseView, reserved: number): StockItemView {
  const { onOrderUnits, onOrder, archived, ...head } = item;
  return {
    ...head,
    reservedUnits: reserved,
    reserved: quantityString(reserved),
    availableUnits: item.balanceUnits - reserved,
    onOrderUnits,
    onOrder,
    archived,
  };
}

/** 订货单补上按它登记的到货单 */
function withArrivals(store: Store, batch: OrderBatchBaseView): OrderBatchView {
  const { progress, ...head } = batch;
  return { ...head, arrivals: requireFlowHooks().batchArrivals(store, batch.id), progress };
}

/** 流水补上来源单据的种类和单号；单号只为这些流水查 */
function withNumbers(store: Store, list: MovementBaseView[]): MovementView[] {
  const isFlow = (m: MovementBaseView) => isFlowMovementSource(m.source_kind) && !!m.source_id;
  const flowIds = [...new Set(list.flatMap((m) => (isFlow(m) ? [Number(m.source_id)] : [])))].filter(Number.isSafeInteger);
  const flows = flowIds.length ? requireFlowHooks().documentNumbers(store, flowIds) : new Map<string, { kind: string; number: string }>();
  return list.map((m) => {
    const flow = isFlow(m) ? flows.get(String(m.source_id)) : undefined;
    const { revisionCount, itemSpecification, material, flute, delta, direction, before, after, ...head } = m;
    return {
      ...head,
      flowNumber: flow?.number,
      flowKind: flow?.kind,
      revisionCount,
      itemSpecification,
      material,
      flute,
      delta,
      direction,
      before,
      after,
    };
  });
}

export class StockViews {
  constructor(
    private readonly store: Store,
    private readonly repo: OperationsRepository,
    private readonly stock: StockItems,
    private readonly batches: OrderBatchService,
  ) {}
  /** 采购单的完整视图：已到货按有效到货单现算，补上到货记录、有效到货金额；列表批量读 */
  purchases(include = false, ids?: RecordIds, supplierIds?: RecordIds): PurchaseView[] {
    const loaded: { arrivals?: ReturnType<FlowOperationsHooks['purchaseArrivals']> } = {};
    const rows = this.repo.purchases(include, ids, supplierIds, (purchaseIds) => {
      loaded.arrivals = requireFlowHooks().purchaseArrivals(this.store, purchaseIds);
      return loaded.arrivals.receivedUnits;
    });
    return loaded.arrivals ? loaded.arrivals.apply(rows) : [];
  }
  /**
   * 采购单列表筛选、排序、统计用的轻量行（ledger/purchase-rows.ts 的 purchaseListRows）；withText 时带明细的文字。
   * 列表只给人看：明细读不出来的那张不列、待记出错记录（core 的 storedData.skipUnreadable），下面的 purchasePage 一样
   */
  purchaseListRows(include: boolean, withText: boolean) {
    return storedData.skipUnreadable(this.store.db, () => purchaseListRows(this.store, include, withText));
  }
  /** 列表里已知有明细读不出来、内容还是原样的采购单编号（上面的轻量行不列它们；列表按它判断这一页要不要重查） */
  skippedPurchases() {
    return skippedPurchaseIds(this.store);
  }
  /** 列表的这一页：只把这几张整张组装（走上面的 purchases），按给的编号顺序回 */
  purchasePage(include: boolean, ids: readonly number[]): PurchaseView[] {
    const byId = new Map(storedData.skipUnreadable(this.store.db, () => this.purchases(include, ids)).map((p) => [p.id, p]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }
  /** 库存品的完整视图：结余、已安排、可用、在途 */
  items(include = false, ids?: RecordIds): StockItemView[] {
    if (Array.isArray(ids) && !ids.length) return [];
    const items = this.repo.items(include, ids),
      reserved = requireFlowHooks().reservedUnits(this.store, ids === undefined ? undefined : typeof ids === 'number' ? [ids] : ids);
    return items.map((item) => withReserved(item, reserved.get(item.id) || 0));
  }
  /**
   * 库存品用过没有：有出入库记录是 moved，没有流水但被单据、采购明细引用是 referenced；只返回用过的。
   * 用过的不能改种类、成品不能换产品（采购库存保存时拦，被单据引用这一项由保存入口算好给它）；
   * 编辑窗读一个库存品时带上 used，数据管理的库存品列表也用它，几处是同一个判断。
   */
  usages(ids: readonly number[]) {
    if (!ids.length) return new Map<number, 'moved' | 'referenced'>();
    const unique = [...new Set(ids)];
    const usage = new Map(this.stock.localUsages(unique));
    const rest = unique.filter((id) => !usage.has(id));
    if (rest.length) for (const id of requireFlowHooks().referencedStock(this.store, rest)) usage.set(id, 'referenced');
    return new Map(
      unique.flatMap((id) => {
        const u = usage.get(id);
        return u ? [[id, u] as const] : [];
      }),
    );
  }
  usage(id: number) {
    return this.usages([id]).get(id) ?? null;
  }
  /** 库存流水（带来源单据的单号）；page 只取其中一段，可以不列几个库存品的（page.withoutItems） */
  movements(query: MovementFilters = {}, page?: MovementSlice) {
    return withNumbers(this.store, this.repo.movements(query, page));
  }
  /** 列表里已知内容读不出来、内容还是原样的库存品编号（流水列表按它排除，同 skippedPurchases） */
  skippedItems() {
    return skippedStockIds(this.store);
  }
  /** 带汇总的一页流水（汇总只要库存品和数量变化，整行只组装这一页） */
  movementPage(query: MovementFilters, page: number, pageSize: number) {
    const found = this.repo.movementPage(query, page, pageSize);
    return { ...found, rows: withNumbers(this.store, found.rows) };
  }
  /** 订货单详情：采购单、合并后的行、按它登记的到货单、进度 */
  batch(id: number) {
    return withArrivals(this.store, this.batches.view(id));
  }
  /** 采购单所在的订货单，不在订货单里是 null */
  batchOfPurchase(purchaseId: number) {
    const id = this.batches.batchIdOf(purchaseId);
    return id === null ? null : this.batch(id);
  }
  /** 还没到齐的订货单（到货页的待到货、今日页、助手） */
  openBatches(filter: Parameters<OrderBatchService['open']>[0] = {}) {
    return this.batches.open(filter).map((b) => withArrivals(this.store, b));
  }
}

/*
 * 体检（assistant 的 system.check）：内容读不出来的采购明细、库存品、订货单的到货安排——采购单列表、今日、经营概况这些
 * 列表和汇总里略过的（core 的 storedData）。逐条按读的同一份结构现读：改好了就不再报，重启后照样查得出来。
 * 报单号、名称，不带内部编号。只读。
 */

/** 全库逐条核对采购明细时一批读多少条（不一次把全部明细的内容读进来） */
const SCAN_BATCH = 500;
const lineRow = rows.purchase_lines.pick({ id: true, document: true });
const lineName = z.object({ number: z.string(), position: z.number() });
const itemRow = rows.stock_items.pick({ id: true, name: true, document: true });
const batchRow = rows.order_batches.pick({ id: true, number: true, schedule: true });

/** 读不出来的采购明细：“采购单 CG-… 的第 n 行明细”（第几行按明细先后） */
function unreadableLines(store: Store) {
  const bad: number[] = [];
  for (let after = 0; ; ) {
    const sql = 'SELECT id,document FROM purchase_lines WHERE id>? ORDER BY id LIMIT ?',
      batch = many(store.db, lineRow, sql, after, SCAN_BATCH);
    if (!batch.length) break;
    for (const l of batch) if (storedData.unreadable(() => readPurchaseLineDocument(l.document, l.id))) bad.push(l.id);
    after = batch[batch.length - 1].id;
  }
  if (!bad.length) return [];
  return many(
    store.db, lineName,
    `SELECT p.number,(SELECT COUNT(*) FROM purchase_lines x WHERE x.purchase_id=l.purchase_id AND x.id<=l.id) AS position
      FROM purchase_lines l JOIN purchases p ON p.id=l.purchase_id WHERE l.id IN (SELECT value FROM json_each(?)) ORDER BY l.id`,
    JSON.stringify(bad),
  ).map((l) => '采购单 ' + l.number + ' 的第 ' + l.position + ' 行明细');
}

/** 内容读不出来的采购明细、库存品、订货单的到货安排，各一句说是哪条 */
export function unreadableRecords(store: Store) {
  const items = many(store.db, itemRow, 'SELECT id,name,document FROM stock_items ORDER BY id')
    .filter((r) => storedData.unreadable(() => readStockDocument(r.document, r.id)))
    .map((r) => '库存品 ' + r.name + ' 的内容');
  const batches = many(store.db, batchRow, 'SELECT id,number,schedule FROM order_batches ORDER BY id')
    .filter((r) => storedData.unreadable(() => readBatchSchedule(r.schedule, r.id)))
    .map((r) => '订货单 ' + r.number + ' 的到货安排');
  return [...unreadableLines(store), ...items, ...batches];
}
