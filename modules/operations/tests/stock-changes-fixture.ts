// 采购库存表主人夹具：为跨模块测试（如财务、删除、更正）构造库存流水与订货批次的读写与篡改。
// 归表主人模块（modules/operations/tests/），封装 stock_movements / stock_movement_revisions / stock_items / purchase_lines / order_batches / order_batch_purchases 的直接 SQL；
// 别的模块的测试读流水、修订记录、库存品、订货单也经这里。
import type { SQLOutputValue } from 'node:sqlite';
import type { Actor, DeletionContext, Store } from '../../core/server/index.js';
import { count, deletionOps, many, one } from '../../core/server/index.js';
import { rows } from '../schema/rows.js';
import { stockLedger } from '../server/index.js';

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
      for (const id of ids) deletionOps.remove(store, deletionContext(who), 'stock_movements', tableRow(store, 'stock_movements', id));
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
