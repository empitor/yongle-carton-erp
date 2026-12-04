// 单据流转的表：生产任务的单位与状态等条件型数据库约束。
// 每条测试一个空业务库，写完核对外键都对得上。
import assert from 'node:assert/strict';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { test } from 'node:test';
import { Store } from '../../core/server/index.js';
import { FINISHED_UNIT, RAW_UNIT } from '../../core/shared/index.js';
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

test('生产任务：单位只有只（存在 document 的 unit 里，没写也不行），没有待核对；别的单据不看这两条', () => {
  withBusinessDb((db) => {
    // 计划日按单据日期填进内容和列，到货单没有
    const flowDoc =
      "INSERT INTO flow_documents(kind,number,date,status,actor_id,actor_name,created_at,updated_at,document,planned_date) VALUES(?,?,?,?,?,?,?,?,CASE ?1 WHEN 'arrival' THEN ?9 ELSE json_set(?9,'$.plannedDate',?3) END,CASE ?1 WHEN 'arrival' THEN NULL ELSE ?3 END)";
    const task = insertId(db, flowDoc, 'task', '虚构-SC-1', '2026-11-01', 'confirmed', 't', '虚构', now, now, JSON.stringify({ unit: FINISHED_UNIT }));
    for (const document of [{ unit: '箱' }, { unit: '个' }, { unit: RAW_UNIT }, { unit: '' }, {}])
      rejects(db, flowDoc, ['task', '虚构-SC-2', '2026-11-01', 'confirmed', 't', '虚构', now, now, JSON.stringify(document)]);
    rejects(db, flowDoc, ['task', '虚构-SC-3', '2026-11-01', 'draft', 't', '虚构', now, now, JSON.stringify({ unit: FINISHED_UNIT })]);
    rejects(db, "UPDATE flow_documents SET status='draft' WHERE id=?", [task]);
    rejects(db, "UPDATE flow_documents SET document=json_set(document,'$.unit','箱') WHERE id=?", [task]);
    accepts(db, flowDoc, ['arrival', '虚构-DH-1', '2026-11-01', 'draft', 't', '虚构', now, now, '{}']);
  });
});
