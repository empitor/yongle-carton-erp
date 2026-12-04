// 采购库存的表：供应商、采购单、订货批次、库存流水与修订记录的条件型数据库约束。
// 每条测试一个空业务库，写完核对外键都对得上。
import assert from 'node:assert/strict';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { test } from 'node:test';
import { Store } from '../../core/server/index.js';
import { RAW_UNIT } from '../../core/shared/index.js';
import { accepts, rejects } from '../../../tests/support/schema-fixture.js';

const now = '2026-11-12T00:00:00.000Z';

/** 在一个空业务库里做完 work，再核对外键都对得上 */
function withBusinessDb(work: (db: DatabaseSync) => void) {
  const store = new Store(':memory:');
  try {
    work(store.db);
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    store.close();
  }
}

/** 插一行，返回它的编号 */
const insertId = (db: DatabaseSync, sql: string, ...params: SQLInputValue[]) =>
  Number(db.prepare(sql).run(...params).lastInsertRowid);
const newSupplier = (db: DatabaseSync) =>
  insertId(db, "INSERT INTO suppliers(name,contact,phone,address,notes,created_at,updated_at) VALUES('虚构供应商','','','','',?,?)", now, now);
const newRawItem = (db: DatabaseSync) =>
  insertId(
    db,
    'INSERT INTO stock_items(name,kind,unit,product_id,raw_key,created_at,updated_at,document) VALUES(?,?,?,?,?,?,?,?)',
    '虚构纸板',
    'raw',
    RAW_UNIT,
    null,
    '键一',
    now,
    now,
    '{}',
  );
const movement =
  'INSERT INTO stock_movements(id,item_id,action,delta_units,before_units,after_units,source_kind,date,notes,actor_id,actor_name,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)';

test('供应商、采购单和订货批次：名称非空，日期要真实存在，预计到货可以不填但不能是空字符串、不能早于下单日；到货安排是 JSON 数组', () => {
  withBusinessDb((db) => {
    const supplier = newSupplier(db);
    rejects(db, "UPDATE suppliers SET name='' WHERE id=?", [supplier]);
    const purchase = insertId(
      db,
      "INSERT INTO purchases(number,supplier_id,supplier_name,order_date,expected_date,status,notes,created_at,updated_at) VALUES('虚构采购单',?,'虚构供应商','2026-11-01',NULL,'待订货','',?,?)",
      supplier,
      now,
      now,
    );
    for (const value of ['2026-02-30', '2026-13-01', '2026-1-1', '', '2026-11-01T08:00:00Z'])
      rejects(db, 'UPDATE purchases SET order_date=? WHERE id=?', [value, purchase]);
    rejects(db, "UPDATE purchases SET expected_date='' WHERE id=?", [purchase]);
    rejects(db, "UPDATE purchases SET expected_date='2026-02-30' WHERE id=?", [purchase]);
    rejects(db, "UPDATE purchases SET expected_date='2026-10-31' WHERE id=?", [purchase]);
    accepts(db, "UPDATE purchases SET expected_date='2026-11-01' WHERE id=?", [purchase]);
    accepts(db, 'UPDATE purchases SET expected_date=NULL WHERE id=?', [purchase]);
    const batch = insertId(
      db,
      "INSERT INTO order_batches(number,supplier_id,order_date,actor_id,actor_name,created_at,updated_at) VALUES('虚构批次',?,'2026-11-01','x','虚构',?,?)",
      supplier,
      now,
      now,
    );
    rejects(db, "UPDATE order_batches SET schedule='{}' WHERE id=?", [batch]);
    rejects(db, "UPDATE order_batches SET schedule='[1,' WHERE id=?", [batch]);
    rejects(db, "UPDATE order_batches SET order_date='2026-02-30' WHERE id=?", [batch]);
    accepts(db, `UPDATE order_batches SET schedule='[{"date":"2026-11-03"}]' WHERE id=?`, [batch]);
  });
});

test('库存流水：日期、数量范围，数量是整数（千分之一为单位），只有盘点能记 0；流水修订记录的前后内容是 JSON', () => {
  withBusinessDb((db) => {
    const raw = newRawItem(db);
    accepts(db, movement, ['m-1', raw, 'in', 1000, 0, 1000, 'manual', '2026-11-01', '', 'x', '虚构', now]);
    // 数量是 0 的流水只有盘点（adjust）能记，表示盘过了、数量没变；别的出入库记 0 被拒。
    // 管理员重写流水时前后结余先按 0/0 插入再重算，这个不拦
    accepts(db, movement, ['m-2', raw, 'adjust', 0, 0, 0, 'manual', '2026-11-01', '', 'x', '虚构', now]);
    for (const [action, source] of [
      ['in', 'manual'],
      ['out', 'manual'],
      ['purchase', 'flow_arrival'],
      ['out', 'flow_delivery'],
      ['in', 'flow_reversal'],
      ['out', 'database-maintenance'],
    ])
      rejects(db, movement, ['m-0', raw, action, 0, 0, 0, source, '2026-11-01', '', 'x', '虚构', now]);
    accepts(db, movement, ['m-4', raw, 'out', -1000, 0, 0, 'database-maintenance', '2026-11-01', '', 'x', '虚构', now]);
    // 已有的非盘点流水也不能改成 0
    rejects(db, "UPDATE stock_movements SET delta_units=0 WHERE id='m-1'", []);
    accepts(db, "UPDATE stock_movements SET delta_units=0,action='adjust' WHERE id='m-4'", []);
    for (const date of ['2026-02-30', '', '2026-11-1'])
      rejects(db, movement, ['m-3', raw, 'in', 1000, 0, 1000, 'manual', date, '', 'x', '虚构', now]);
    rejects(db, movement, ['m-3', raw, 'in', 1000000000000, 0, 1000, 'manual', '2026-11-01', '', 'x', '虚构', now]);
    rejects(db, movement, ['m-3', raw, 'out', -1000, 0, -1000, 'manual', '2026-11-01', '', 'x', '虚构', now]);
    rejects(
      db,
      movement,
      ['m-3', raw, 'in', 1.5, 0, 1000, 'manual', '2026-11-01', '', 'x', '虚构', now],
      /cannot store REAL value in INTEGER column/,
    );
    const revision =
      'INSERT INTO stock_movement_revisions(movement_id,item_id,at,actor_id,actor_name,reason,before_document,after_document) VALUES(?,?,?,?,?,?,?,?)';
    accepts(db, revision, ['m-1', raw, now, 'x', '虚构', '虚构原因', '{}', null]);
    rejects(db, revision, ['m-1', raw, now, 'x', '虚构', '虚构原因', '{bad', null]);
    rejects(db, revision, ['m-1', raw, now, 'x', '虚构', '虚构原因', '{}', '{bad']);
    rejects(db, revision, ['m-1', 0, now, 'x', '虚构', '虚构原因', '{}', null]);
  });
});
