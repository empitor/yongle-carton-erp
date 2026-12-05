import { rows } from '../../schema/rows.js';
import { AppError, many, one, parseStoredJson, type Store } from '../../../core/server/index.js';
import { sales } from '../../../sales/server/index.js';
import { quantityString, quantityUnits } from '../../../core/shared/index.js';
import { isFlowMovementSource, movementSource, stockBatches, type StockBatchesResponse, type StockBatchView } from '../../shared/index.js';
import { readStockDocument } from '../ledger/stock-document.js';
import { requireFlowHooks, type ProductionFact } from '../registry.js';

/**
 * 成品库存按每次完工分批。查询按编号批量取：库存品、流水、完工单、生产任务、订单客户、原材料各至多一次。
 * 有来源被改成系统维护的流水时，再按这一批的流水编号查一次修订记录。
 */
/** 默认只给最近这么多个已发完的批次 */
const RECENT_DEPLETED = 20;

type Entry = ReturnType<typeof stockBatches>['entries'][number];
/** 推算批次用的一笔流水（modules/operations/shared/stock-batches.ts 的 BatchMovement），加上其他入库显示的备注和登记人 */
type Movement = {
  id: string;
  seq: number;
  createdAt: string;
  date: string;
  delta: number;
  action: string;
  sourceKind: string;
  sourceId: string | null;
  orderId: number | null;
  restored: { sourceKind: string; sourceId: string } | null;
  notes: string;
  actorName: string;
};

function positiveIds(list: Iterable<string | number | null>): number[] {
  return [...new Set([...list].map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))];
}
const movementRow = rows.stock_movements.pick({
  seq: true,
  id: true,
  created_at: true,
  date: true,
  delta_units: true,
  action: true,
  source_kind: true,
  source_id: true,
  customer_order_id: true,
  notes: true,
  actor_name: true,
});
/** 修订记录里改写前那一行流水（整行，见 modules/operations/server 的 recordMovementRevision）：只看来源 */
const revisedSource = rows.stock_movements.pick({ source_kind: true, source_id: true });

/** 这个库存品的全部流水（推算批次用）；其他入库显示“原因”“操作人”用它的备注和登记人 */
function movementsOf(store: Store, stockId: number) {
  return many(
    store.db,
    movementRow,
    'SELECT seq,id,created_at,date,delta_units,action,source_kind,source_id,customer_order_id,notes,actor_name FROM stock_movements WHERE item_id=? ORDER BY created_at,seq',
    stockId,
  ).map((r): Movement => ({
    id: r.id,
    seq: r.seq,
    createdAt: r.created_at,
    date: r.date,
    delta: r.delta_units,
    action: r.action,
    sourceKind: r.source_kind,
    sourceId: r.source_id,
    orderId: r.customer_order_id,
    restored: null,
    notes: r.notes,
    actorName: r.actor_name,
  }));
}

/**
 * 删单据选“库存不动”时流水来源被改成系统维护（modules/flow/server/deletion.ts），改写前的来源在修订记录的 before_document 里。
 * 只在有这种流水时查一次，按编号集合取，每条取最后一次“改写前还挂着单据”的那条修订。只用来配对冲销，见 modules/operations/shared/stock-batches.ts
 */
function restoreSources(store: Store, movements: Movement[]) {
  const maintained = movements.filter((m) => m.sourceKind === movementSource.maintenance);
  if (!maintained.length) return;
  const last = new Map<string, { sourceKind: string; sourceId: string }>();
  for (const r of many(
    store.db,
    rows.stock_movement_revisions.pick({ movement_id: true, before_document: true }),
    'SELECT movement_id,before_document FROM stock_movement_revisions WHERE movement_id IN (SELECT value FROM json_each(?)) ORDER BY id',
    JSON.stringify(maintained.map((m) => m.id)),
  )) {
    const before = parseStoredJson(revisedSource, r.before_document, 'stock_movement_revisions.before_document（流水 ' + r.movement_id + '）');
    if (isFlowMovementSource(before.source_kind) && before.source_id != null)
      last.set(r.movement_id, { sourceKind: before.source_kind, sourceId: before.source_id });
  }
  for (const m of maintained) m.restored = last.get(m.id) ?? null;
}

function productionOf(store: Store, movements: Movement[]) {
  const ids = positiveIds(movements.filter((m) => m.sourceKind === movementSource.production && m.delta > 0).map((m) => m.sourceId));
  const docs = requireFlowHooks().productionFacts(store, ids);
  const production = new Map<string, { orderIds: readonly number[]; taskId: number | null; correctionOf: string | null }>();
  const reversed = new Map<string, { taskId: number | null }>();
  for (const [key, d] of docs) {
    if (d.reversed) reversed.set(key, { taskId: d.taskId });
    else production.set(key, {
      orderIds: d.task?.orderIds ?? [],
      taskId: d.taskId,
      correctionOf: d.correctionOf === null ? null : String(d.correctionOf),
    });
  }
  return { docs, production, reversed };
}

/** 只取要显示的批次用到的订单标签和原材料。 */
function shownRefs(store: Store, shownDocs: ProductionFact[]) {
  const orders = sales(store).orderLabels(positiveIds(shownDocs.flatMap((d) => d.task?.orderIds ?? [])));
  const raws = new Map<number, { name: string; material: string; flute: string }>();
  for (const r of many(
    store.db,
    rows.stock_items.pick({ id: true, name: true, document: true }),
    'SELECT id,name,document FROM stock_items WHERE id IN (SELECT value FROM json_each(?))',
    JSON.stringify(positiveIds(shownDocs.flatMap((d) => d.materials.map((m) => m.stockId)))),
  )) {
    const doc = readStockDocument(r.document, r.id);
    raws.set(r.id, { name: r.name, material: doc.material.trim(), flute: doc.flute.trim() });
  }
  return { orders, raws };
}

/** 一批用了哪些原材料、各多少（领用减退回，用量是 0 的不列）；尺寸已经在名称里，不再重复，材质、楞型单独给，有才写 */
function materialsOf(d: ProductionFact, raws: ReturnType<typeof shownRefs>['raws']) {
  return d.materials.flatMap((m) => {
    const raw = raws.get(m.stockId),
      used = quantityUnits(m.issued) - quantityUnits(m.returned);
    if (!raw || used <= 0) return [];
    return [{ stockId: m.stockId, name: raw.name, material: raw.material, flute: raw.flute, quantity: quantityString(used) }];
  });
}

/** 批次的单据信息。其他入库的操作人取登记流水的人。 */
function documentPart(doc: ProductionFact | undefined, movement: Movement | undefined, refs: ReturnType<typeof shownRefs>) {
  if (!doc)
    return {
      documentId: null, number: null, documentVersion: null, taskId: null, taskNumber: null,
      orders: [], materials: [], operator: movement?.actorName ?? '', notes: '',
    };
  return {
    documentId: doc.id,
    number: doc.number,
    documentVersion: doc.version,
    taskId: doc.task ? doc.taskId : null,
    taskNumber: doc.task?.number ?? null,
    orders: (doc.task?.orderIds ?? []).flatMap((id) => refs.orders.get(id) ?? []),
    materials: materialsOf(doc, refs.raws),
    operator: doc.operator,
    notes: doc.notes,
  };
}

function batchView(entry: Entry, movement: Movement | undefined, doc: ProductionFact | undefined, refs: ReturnType<typeof shownRefs>): StockBatchView {
  return {
    key: entry.movementId,
    kind: entry.kind,
    date: entry.date,
    label: entry.label,
    inQuantity: quantityString(entry.inUnits),
    remaining: quantityString(entry.remainingUnits),
    remainingUnits: entry.remainingUnits,
    ...documentPart(doc, entry.kind === 'other' ? movement : undefined, refs),
    reason: entry.kind === 'other' ? (movement?.notes ?? '').trim() : '',
  };
}

export function stockItemBatches(store: Store, stockId: number, options: { allDepleted?: boolean } = {}): StockBatchesResponse {
  const item = one(store.db, rows.stock_items.pick({ id: true, kind: true, unit: true }), 'SELECT id,kind,unit FROM stock_items WHERE id=?', stockId);
  if (!item) throw new AppError('库存品不存在。', 404);
  if (item.kind !== 'finished') throw new AppError('只有成品库存按完工分批显示。', 400);
  const movements = movementsOf(store, stockId);
  restoreSources(store, movements);
  const { docs, production, reversed } = productionOf(store, movements);
  const result = stockBatches(movements, production, reversed);
  // 完工批次在前、其他入库在后，各自按日期倒序，同一天后登记的在前。
  const newestFirst = [...result.entries].sort(
    (a, b) => (a.kind === b.kind ? 0 : a.kind === 'batch' ? -1 : 1) || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0) || b.position - a.position,
  );
  const open = newestFirst.filter((e) => e.remainingUnits > 0);
  const depletedAll = newestFirst.filter((e) => e.remainingUnits <= 0);
  const depleted = options.allDepleted ? depletedAll : depletedAll.slice(0, RECENT_DEPLETED);
  const docOf = (e: Entry) => (e.sourceId ? docs.get(e.sourceId) : undefined);
  const refs = shownRefs(store, [...open, ...depleted].flatMap((e) => docOf(e) ?? []));
  const movementById = new Map(movements.map((m) => [m.id, m]));
  const view = (e: Entry) => batchView(e, movementById.get(e.movementId), docOf(e), refs);
  return {
    stockItemId: item.id,
    unit: item.unit,
    balance: quantityString(result.balanceUnits),
    open: open.map(view),
    depleted: depleted.map(view),
    depletedTotal: depletedAll.length,
    unmatchedUnits: result.unmatchedUnits,
    unmatched: quantityString(Math.abs(result.unmatchedUnits)),
  };
}
