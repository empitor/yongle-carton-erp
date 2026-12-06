// 采购库存表主人夹具：为跨模块测试（如财务、删除、更正）构造库存流水与订货批次的读写与篡改。
// 归表主人模块（modules/operations/tests/），封装 stock_movements / stock_movement_revisions / stock_items / purchase_lines / order_batches / order_batch_purchases 的直接 SQL；
// 别的模块的测试读流水、修订记录、库存品、订货单也经这里。
import type { SQLInputValue, SQLOutputValue } from 'node:sqlite';
import { z } from 'zod';
import type { Actor, DeletionContext, Store } from '../../core/server/index.js';
import { count, many, one } from '../../core/server/index.js';
import { registeredDeletion } from '../../lifecycle/tests/lifecycle-support-fixture.js';
import { rows } from '../schema/rows.js';
import { operationsForFlow } from '../server/index.js';

/** 写流水、版本号的插座成员（operationsForFlow.ledger） */
const stockLedger = operationsForFlow.ledger;

// 别的模块的测试要用的、只在采购库存一端的东西：库存品单位、库存品基本视图，流水页的筛选、采购单的下一步
export { stockUnit } from '../server/stock/stock-items.js';
export type { StockItemBaseView } from '../server/sockets/base-views.js';
export { movementListFilters } from '../web/movement-range.js';
export { purchaseNextSteps } from '../web/purchase-step.js';

const deletionContext = (who: Actor): DeletionContext => ({ actor: who, at: new Date().toISOString(), mark: {}, updated: () => [] });

function tableRow(store: Store, table: 'stock_movements' | 'stock_items', id: SQLOutputValue) {
  const row = store.db.prepare('SELECT rowid AS __rowid,* FROM ' + table + ' WHERE id=?').get(id);
  if (!row) throw new Error('测试数据：' + table + ' 里没有 ' + String(id));
  return { ...row, __rowid: Number(row.__rowid) };
}

/** 库存流水与库存品的测试变更：无法通过生产入口构造的回填日期、历史修订、跨类变更由表主人封装 */
export function stockChanges(store: Store, who: Actor) {
  return {
    /** 库存流水被物理删除：走删除规则（留修订记录、库存品版本号加一） */
    removeMovements(ids: string[]) {
      for (const id of ids) registeredDeletion.remove(store, deletionContext(who), 'stock_movements', tableRow(store, 'stock_movements', id));
    },
    /** 把单据冲销或退货撤销的流水日期挪到指定 date，模拟“那天发生” */
    moveMovements(source: { kind: 'flow_reversal' | 'purchase_return'; id: number }, date: string, inbound = false) {
      store.db
        .prepare('UPDATE stock_movements SET date=? WHERE source_kind=? AND source_id=?' + (inbound ? ' AND delta_units>0' : ''))
        .run(date, source.kind, String(source.id));
    },
    /** 模拟管理员修订流水：先留修订记录，再改流水字段 */
    reviseMovement(id: string, patch: { delta_units?: number; notes?: string }) {
      const before = tableRow(store, 'stock_movements', id);
      stockLedger.recordMovementRevision(store, who, '虚构修订', before, { ...before, ...patch });
      if (patch.delta_units != null) store.db.prepare('UPDATE stock_movements SET delta_units=? WHERE id=?').run(patch.delta_units, id);
      if (patch.notes != null) store.db.prepare('UPDATE stock_movements SET notes=? WHERE id=?').run(patch.notes, id);
    },
    /** 构造登记时间早于今天的回填流水（指定编号与登记时间） */
    backdatedMovement(
      m: Record<'id' | 'action' | 'source_kind' | 'date' | 'notes' | 'created_at', string> &
        Record<'item_id' | 'delta_units' | 'before_units' | 'after_units', number>,
    ) {
      store.db
        .prepare(
          `INSERT INTO stock_movements(id,item_id,action,delta_units,before_units,after_units,source_kind,source_id,date,notes,actor_id,actor_name,created_at)
          VALUES(?,?,?,?,?,?,?,NULL,?,?,?,?,?)`,
        )
        .run(m.id, m.item_id, m.action, m.delta_units, m.before_units, m.after_units, m.source_kind, m.date, m.notes, who.id, who.name, m.created_at);
    },
    /** 构造校验失败和类别变更（没有生产入口允许这样换库存品类别；数据库照常校验约束） */
    stockItem(id: number, values: { unit: string } | { kind: string; unit: string; raw_key: string | null; product_id: number | null }) {
      if ('kind' in values) {
        store.db
          .prepare('UPDATE stock_items SET kind=?,unit=?,raw_key=?,product_id=?,version=version+1 WHERE id=?')
          .run(values.kind, values.unit, values.raw_key, values.product_id, id);
      } else {
        store.db.prepare('UPDATE stock_items SET unit=?,version=version+1 WHERE id=?').run(values.unit, id);
      }
    },
  };
}

/** 把几张采购单合成一张订货单（各自原来的订货单里去掉它们），返回订货单编号 */
export function mergeIntoBatch(
  store: Store,
  supplierId: number,
  number: string,
  purchases: { id: number }[],
  date = '2026-11-01',
) {
  store.db.exec('DELETE FROM order_batch_purchases WHERE purchase_id IN (' + purchases.map((p) => p.id).join(',') + ')');
  const id = Number(
    store.db
      .prepare(
        "INSERT INTO order_batches(number,supplier_id,order_date,actor_id,actor_name,created_at,updated_at) VALUES(?,?,?,'tester','虚构采购员','t','t')",
      )
      .run(number, supplierId, date).lastInsertRowid,
  );
  for (const p of purchases) store.db.prepare('INSERT INTO order_batch_purchases(batch_id,purchase_id) VALUES(?,?)').run(id, p.id);
  return id;
}

/** 查一组采购明细各自属于哪几张采购单（去重） */
export function purchaseIdsOfLines(store: Store, lineIds: number[]) {
  return store.db
    .prepare('SELECT DISTINCT purchase_id FROM purchase_lines WHERE id IN (SELECT value FROM json_each(?))')
    .all(JSON.stringify(lineIds))
    .map((r) => Number(r.purchase_id));
}

/** 把采购单划进指定订货单（先从原订货单里去掉） */
export function assignPurchaseToBatch(store: Store, batchId: number, purchaseId: number) {
  store.db.prepare('DELETE FROM order_batch_purchases WHERE purchase_id=?').run(purchaseId);
  store.db.prepare('INSERT INTO order_batch_purchases(batch_id,purchase_id) VALUES(?,?)').run(batchId, purchaseId);
}

/** 到货更正测试读流水（按 rowid 序，含 purchase_line_id） */
export function listArrivalMovements(store: Store) {
  return store.db
    .prepare('SELECT id,source_kind,source_id,delta_units,date,purchase_line_id FROM stock_movements ORDER BY rowid')
    .all()
    .map((m) => ({ ...m }));
}

/** 送货更正测试读流水（按 rowid 序，含 notes） */
export function listDeliveryMovements(store: Store) {
  return store.db
    .prepare('SELECT id,source_kind,source_id,delta_units,date,notes FROM stock_movements ORDER BY rowid')
    .all()
    .map((m) => ({ ...m }));
}

/** 订单连带改送货单测试读流水（按 seq 序，含 item_id、customer_order_id） */
export function listOrderedMovements(store: Store) {
  return store.db
    .prepare('SELECT seq,id,item_id,delta_units,source_kind,source_id,customer_order_id FROM stock_movements ORDER BY seq')
    .all()
    .map((m) => ({ ...m }));
}

/** 库存流水修订记录总数 */
export function countMovementRevisions(store: Store) {
  return count(store.db, 'SELECT count(*) FROM stock_movement_revisions');
}

/** 库存流水（stock_movements）全部列，按记流水的顺序（seq）；只要某一种来源或某个库存品的给条件。条数用 .length */
export function movementRows(store: Store, filter: { sourceKind?: string; itemId?: number } = {}) {
  return many(store.db, rows.stock_movements, 'SELECT * FROM stock_movements ORDER BY seq').filter(
    (m) => (filter.sourceKind === undefined || m.source_kind === filter.sourceKind) && (filter.itemId === undefined || m.item_id === filter.itemId),
  );
}

/** 一笔库存流水的全部列（按流水编号；没有就让测试失败） */
export function movementRow(store: Store, id: string) {
  const row = one(store.db, rows.stock_movements, 'SELECT * FROM stock_movements WHERE id=?', id);
  if (!row) throw new Error('测试数据：没有流水 ' + id);
  return row;
}

/** 有人直接改了库：改一笔流水的数量或备注，不留修订记录、不动库存品版本（区别于 stockChanges().reviseMovement） */
export function tamperMovement(store: Store, id: string, patch: { delta_units?: number; notes?: string }) {
  if (patch.delta_units != null) store.db.prepare('UPDATE stock_movements SET delta_units=? WHERE id=?').run(patch.delta_units, id);
  if (patch.notes != null) store.db.prepare('UPDATE stock_movements SET notes=? WHERE id=?').run(patch.notes, id);
}

/** 有人直接改了库：删掉几笔流水，不走删除规则、不留修订记录（区别于 stockChanges().removeMovements） */
export function dropMovements(store: Store, ids: readonly string[]) {
  for (const id of ids) store.db.prepare('DELETE FROM stock_movements WHERE id=?').run(id);
}

/** 流水修订记录（stock_movement_revisions）全部列，按编号；只要某笔流水或某个库存品的给条件。条数用 .length */
export function revisionRows(store: Store, filter: { movementId?: string; itemId?: number } = {}) {
  return many(store.db, rows.stock_movement_revisions, 'SELECT * FROM stock_movement_revisions ORDER BY id').filter(
    (r) => (filter.movementId === undefined || r.movement_id === filter.movementId) && (filter.itemId === undefined || r.item_id === filter.itemId),
  );
}

/** 库存品那一行的全部列（含视图里没有的查重键 raw_key）；没有是 undefined（核对“删掉了”） */
export const stockItemRow = (store: Store, id: number) => one(store.db, rows.stock_items, 'SELECT * FROM stock_items WHERE id=?', id);

/** 订货单（order_batches）全部列，按编号；条数用 .length，到货安排 schedule 是 JSON 文字 */
export const batchRows = (store: Store) => many(store.db, rows.order_batches, 'SELECT * FROM order_batches ORDER BY id');

/** 订货单里有哪些采购单（order_batch_purchases），按订货单、采购单排 */
export const batchLinks = (store: Store) =>
  many(store.db, rows.order_batch_purchases, 'SELECT * FROM order_batch_purchases ORDER BY batch_id,purchase_id');

/** 把采购单从它的订货单里去掉（订货单本身留着） */
export function detachPurchaseFromBatch(store: Store, purchaseId: number) {
  store.db.prepare('DELETE FROM order_batch_purchases WHERE purchase_id=?').run(purchaseId);
}

/** 清掉所有订货单和其中的采购单（已订货的采购单保存时各自有一张，测试要重新组合时先清） */
export function clearBatches(store: Store) {
  store.db.exec('DELETE FROM order_batch_purchases; DELETE FROM order_batches;');
}

/** 有人直接改了库：把几张采购单各条明细的已到货缓存（received_units，千分整数）加上 delta，模拟缓存和到货对不上 */
export function tamperReceivedUnits(store: Store, purchaseIds: readonly number[], delta: number) {
  for (const id of purchaseIds) store.db.prepare('UPDATE purchase_lines SET received_units=received_units+? WHERE purchase_id=?').run(delta, id);
}

/** 直接删订货单那一行（不走删除规则、不先拆开采购单）：给单据流转测“被到货单引用着的订货单删不掉”的外键 */
export function deleteBatchRow(store: Store, batchId: number) {
  store.db.prepare('DELETE FROM order_batches WHERE id=?').run(batchId);
}

/** 有人直接改了库：把一条采购明细的计划数量（quantity_units，千分整数）改掉，不动已到货、不加版本号 */
export function tamperPlannedUnits(store: Store, lineId: number, quantityUnits: number) {
  store.db.prepare('UPDATE purchase_lines SET quantity_units=? WHERE id=?').run(quantityUnits, lineId);
}

/**
 * 有人直接改了库：把一张采购单全部明细的内容（purchase_lines.document）写成读不出来的文字，造“与本次读取无关的坏明细”。
 * 库里有约束不让写坏内容，这里临时关掉约束检查来造，写完马上打开。
 */
export function corruptPurchaseLineDocuments(store: Store, purchaseId: number) {
  store.db.exec('PRAGMA ignore_check_constraints=ON');
  try {
    store.db.prepare('UPDATE purchase_lines SET document=? WHERE purchase_id=?').run('not-json', purchaseId);
  } finally {
    store.db.exec('PRAGMA ignore_check_constraints=OFF');
  }
}

/**
 * 有人直接改了库：把一张采购单全部明细内容（purchase_lines.document）里的一项改成任意值（path 是 JSON 路径，值按 JSON 写，
 * 可以不合结构），不加版本号；测“读不出来的采购明细”（区别于 corruptPurchaseLineDocuments 写成不是 JSON 的文字）
 */
export function tamperPurchaseLineDocuments(store: Store, purchaseId: number, path: string, value: unknown) {
  store.db
    .prepare('UPDATE purchase_lines SET document=json_set(document,?,json(?)) WHERE purchase_id=?')
    .run(path, JSON.stringify(value), purchaseId);
}

/** 有人直接改了库：把库存品内容（stock_items.document）里的一项改成任意值（可以不合结构），不加版本号；测“读不出来的库存品” */
export function tamperStockItemDocument(store: Store, id: number, path: string, value: unknown) {
  store.db.prepare('UPDATE stock_items SET document=json_set(document,?,json(?)) WHERE id=?').run(path, JSON.stringify(value), id);
}

/** 有人直接改了库：把订货单的到货安排（order_batches.schedule）整份换成 schedule（按 JSON 写，可以不合结构），不加版本号 */
export function tamperBatchSchedule(store: Store, batchId: number, schedule: unknown) {
  store.db.prepare('UPDATE order_batches SET schedule=? WHERE id=?').run(JSON.stringify(schedule), batchId);
}

/** 采购库存按编号组装一张订货单时发的那句读法（给监听 db.prepare 的测试数“组装了几份”）；读法改了只改这里 */
export const isBatchAssembly = (sql: unknown) => sql === 'SELECT * FROM order_batches WHERE id=?';

/**
 * 造写入失败：同一张单据的第二笔冲回流水（flow_reversal）写入时报“fictional second reversal failed”，测撤销整单回滚；
 * 返回去掉这个故障的函数
 */
export function failSecondReversalMovement(store: Store) {
  store.db.exec(`CREATE TRIGGER fail_second_reversal BEFORE INSERT ON stock_movements
    WHEN NEW.source_kind='flow_reversal' AND EXISTS (
      SELECT 1 FROM stock_movements WHERE source_kind='flow_reversal' AND source_id=NEW.source_id
    ) BEGIN SELECT RAISE(ABORT, 'fictional second reversal failed'); END;`);
  return () => store.db.exec('DROP TRIGGER fail_second_reversal');
}

/** 有人直接改了库：把一笔流水改挂到另一个来源编号（source_id，null 是没挂编号），数量、结余不动，不留修订记录 */
export function rehangMovement(store: Store, id: string, sourceId: string | null) {
  store.db.prepare('UPDATE stock_movements SET source_id=? WHERE id=?').run(sourceId, id);
}

/** 有人直接改了库：一笔流水记的结余（after_units，千分整数）加上 delta，数量不动，造“前后结余和逐笔重算对不上” */
export function shiftMovementBalance(store: Store, id: string, delta: number) {
  store.db.prepare('UPDATE stock_movements SET after_units=after_units+? WHERE id=?').run(delta, id);
}

/** 有人直接改了库：改采购单给哪张订单订的料（不给不动）和预计到货日，不加版本号、不留审计 */
export function forcePurchasePlan(store: Store, id: number, plan: { customerOrderId?: number; expectedDate: string }) {
  if (plan.customerOrderId !== undefined)
    store.db.prepare('UPDATE purchases SET customer_order_id=? WHERE id=?').run(plan.customerOrderId, id);
  store.db.prepare('UPDATE purchases SET expected_date=? WHERE id=?').run(plan.expectedDate, id);
}

type CopiedStockTable = 'purchases' | 'purchase_lines' | 'stock_items' | 'stock_movements';
/** 抄采购库存表的一行（按 id 找）：自增编号另取，set 里的列换成给的值；返回新行的 rowid */
function copyStockRow(store: Store, table: CopiedStockTable, id: number | string, set: Record<string, SQLInputValue>) {
  const columns = many(store.db, z.object({ name: z.string(), type: z.string(), pk: z.number() }), 'PRAGMA table_info(' + table + ')')
    .filter((c) => !(c.pk === 1 && c.type === 'INTEGER'))
    .map((c) => c.name);
  const values = columns.map((c) => (Object.hasOwn(set, c) ? '?' : c));
  const params = columns.flatMap((c) => (Object.hasOwn(set, c) ? [set[c]] : []));
  const sql = `INSERT INTO ${table}(${columns.join(',')}) SELECT ${values.join(',')} FROM ${table} WHERE id=?`;
  return Number(store.db.prepare(sql).run(...params, id).lastInsertRowid);
}

/**
 * 造历史数据（不经采购保存，量读测试把表撑大）：把一张采购单和它的全部明细照抄一份，单号后面加 suffix、改挂到订单
 * customerOrderId；返回新采购单编号和新明细编号（和原明细同序）。状态、到货缓存都和原单一样，不抄到货流水。
 */
export function copyPurchase(store: Store, id: number, suffix: string, customerOrderId: number) {
  const number = one(store.db, z.object({ number: z.string() }), 'SELECT number FROM purchases WHERE id=?', id)?.number;
  if (number === undefined) throw new Error('测试数据：没有采购单 ' + id);
  const copied = copyStockRow(store, 'purchases', id, { number: number + suffix, customer_order_id: customerOrderId });
  const lines = many(store.db, rows.purchase_lines.pick({ id: true }), 'SELECT id FROM purchase_lines WHERE purchase_id=? ORDER BY id', id);
  return { id: copied, lineIds: lines.map((l) => copyStockRow(store, 'purchase_lines', l.id, { purchase_id: copied })) };
}

/**
 * 造历史数据（量读测试把表撑大）：把一种纸板照抄一份（查重键后面加 suffix），连同它的第一笔流水（编号后面加 suffix）；
 * 返回新库存品编号。抄出来的纸板有和原来第一笔一样的库存。
 */
export function copyStockedRaw(store: Store, itemId: number, suffix: string) {
  const item = stockItemRow(store, itemId);
  if (!item?.raw_key) throw new Error('测试数据：' + itemId + ' 不是纸板');
  const first = one(store.db, rows.stock_movements.pick({ id: true }), 'SELECT id FROM stock_movements WHERE item_id=? ORDER BY seq LIMIT 1', itemId);
  if (!first) throw new Error('测试数据：纸板 ' + itemId + ' 没有流水');
  const copied = copyStockRow(store, 'stock_items', itemId, { raw_key: item.raw_key + suffix });
  copyStockRow(store, 'stock_movements', first.id, { id: first.id + suffix, item_id: copied });
  return copied;
}

/** 全库重算库存的两句：逐个库存品重排流水结余时读全部库存品、读全部采购明细的已到货（给监听 db.prepare 的测试核对没整库重算）；写法改了只改这里 */
export const isWholeStockRecompute = (sql: string) =>
  sql === 'SELECT id,name FROM stock_items' || sql === 'SELECT id,purchase_id,received_units FROM purchase_lines ORDER BY id';

/** 虚构故障：改采购单时库直接报“虚构：改采购单失败”（测登记到货半路出错整单回滚）；交回撤掉故障的函数 */
export function failPurchaseUpdate(store: Store) {
  store.db.exec("CREATE TRIGGER fail_purchase_update BEFORE UPDATE ON purchases BEGIN SELECT RAISE(ABORT,'虚构：改采购单失败'); END");
  return () => store.db.exec('DROP TRIGGER fail_purchase_update');
}

/** 拦全部流水，或只拦一种来源的（撤销单据冲回的、送货出库的）；整句写死在这里 */
const failingMovementTriggers = {
  all: "CREATE TRIGGER fail_movement_insert BEFORE INSERT ON stock_movements BEGIN SELECT RAISE(ABORT,'虚构：写流水失败'); END",
  flow_reversal:
    "CREATE TRIGGER fail_movement_insert BEFORE INSERT ON stock_movements WHEN NEW.source_kind='flow_reversal' BEGIN SELECT RAISE(ABORT,'虚构：写流水失败'); END",
  flow_delivery:
    "CREATE TRIGGER fail_movement_insert BEFORE INSERT ON stock_movements WHEN NEW.source_kind='flow_delivery' BEGIN SELECT RAISE(ABORT,'虚构：写流水失败'); END",
} as const;

/**
 * 虚构故障：写库存流水时库直接报“虚构：写流水失败”（测入库、更正半路出错整单回滚）；给了 sourceKind 只拦这种来源的流水。
 * 交回撤掉故障的函数
 */
export function failMovementInsert(store: Store, sourceKind?: 'flow_reversal' | 'flow_delivery') {
  store.db.exec(failingMovementTriggers[sourceKind ?? 'all']);
  return () => store.db.exec('DROP TRIGGER fail_movement_insert');
}

/** 虚构故障：写流水修订记录时库直接报“虚构：写修订记录失败”（测连带改单半路出错全部回滚）；交回撤掉故障的函数 */
export function failRevisionInsert(store: Store) {
  store.db.exec("CREATE TRIGGER fail_revision_insert BEFORE INSERT ON stock_movement_revisions BEGIN SELECT RAISE(ABORT,'虚构：写修订记录失败'); END");
  return () => store.db.exec('DROP TRIGGER fail_revision_insert');
}
