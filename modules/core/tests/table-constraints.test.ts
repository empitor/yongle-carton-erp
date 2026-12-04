// 基础的表：审计、归档标记与永久删除墓碑的条件型数据库约束。
// 每条测试一个空业务库，写完核对外键都对得上。
import assert from 'node:assert/strict';
import type { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Store } from '../server/index.js';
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

test('审计、归档标记、墓碑：来源只有四种入口，动作、对象不为空，编号从 1 起，内容是 JSON', () => {
  withBusinessDb((db) => {
    const audit = 'INSERT INTO business_audit(at,actor_id,actor_name,source,action,entity,record_id,document) VALUES(?,?,?,?,?,?,?,?)';
    // 来源只有四种入口（modules/core/shared/audit-sources.ts）；动作、对象跟着功能增加，只要求不为空
    accepts(db, audit, [now, 'x', '虚构', 'assistant', '以后新加的动作', '以后新加的对象', null, '{}']);
    rejects(db, audit, [now, 'x', '虚构', '', 'create', 'customers', 1, '{}']);
    rejects(db, audit, [now, 'x', '虚构', 'business-ui', 'create', 'customers', 1, '{}']);
    rejects(db, audit, [now, 'x', '虚构', 'page', '', 'customers', 1, '{}']);
    rejects(db, audit, [now, 'x', '虚构', 'page', 'create', '', 1, '{}']);
    rejects(db, audit, [now, 'x', '虚构', 'page', 'create', 'customers', 0, '{}']);
    rejects(db, audit, [now, 'x', '虚构', 'page', 'create', 'customers', 1, '{bad']);
    // 归档标记、墓碑的记录种类不列枚举（各模块登记，写入前由程序核对），库里只要求不为空
    const lifecycle = 'INSERT INTO record_lifecycle(entity,record_id,archived_at,actor_id) VALUES(?,?,?,?)';
    accepts(db, lifecycle, ['flow_delivery', 1, now, 'x']);
    accepts(db, lifecycle, ['以后新加的种类', 1, now, 'x']);
    rejects(db, lifecycle, ['customers', 0, now, 'x']);
    rejects(db, lifecycle, ['', 2, now, 'x']);
    const tombstone = 'INSERT INTO permanent_record_deletions(entity,record_id,deleted_at,actor_id,label) VALUES(?,?,?,?,?)';
    accepts(db, tombstone, ['stock_items', 1, now, 'x', '虚构']);
    accepts(db, tombstone, ['以后新加的种类', 1, now, 'x', '虚构']);
    rejects(db, tombstone, ['', 2, now, 'x', '虚构']);
  });
});
