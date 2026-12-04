// 采购库存表主人夹具：为跨模块测试（如财务、删除、更正）构造库存流水与订货批次的读写与篡改。
// 归表主人模块（modules/operations/tests/），封装 stock_movements / stock_movement_revisions / stock_items / purchase_lines / order_batches 的直接 SQL。
import type { SQLOutputValue } from 'node:sqlite';
import type { Actor, DeletionContext, Store } from '../../core/server/index.js';
import { count, deletionOps } from '../../core/server/index.js';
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
