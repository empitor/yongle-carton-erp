// 收件箱的表：附件四列同有同无、转单状态一致、处理人与处理时间成对以及文件大小/哈希/BLOB 约束。
// 每条测试一个空业务库，写完核对外键都对得上。
import assert from 'node:assert/strict';
import type { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Store } from '../../core/server/index.js';
import { accepts, rejects, sha } from '../../../tests/support/schema-fixture.js';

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

test('收件箱：附件四列同有同无，转成了什么和状态对得上，处理人和处理时间一起记；文件大小和摘要对得上', () => {
  withBusinessDb((db) => {
    const inbox = 'INSERT INTO inbox_items(channel,external_id,kind,file_name,file_mime,file_size,file_sha256,received_at,created_at) VALUES(?,?,?,?,?,?,?,?,?)';
    accepts(db, inbox, ['manual', 'a', 'text', null, null, null, null, now, now]);
    accepts(db, inbox, ['wecom_bot', 'b', 'file', '虚构.pdf', 'application/pdf', 3, sha('a'), now, now]);
    accepts(db, inbox, ['feishu_bot', 'b', 'text', null, null, null, null, now, now]);
    accepts(db, inbox, ['dingtalk_bot', 'b', 'text', null, null, null, null, now, now]);
    rejects(db, inbox, ['manual', 'c', 'file', '虚构.pdf', null, null, null, now, now]);
    rejects(db, inbox, ['manual', 'c', 'file', '虚构.pdf', 'application/pdf', -1, sha('a'), now, now]);
    rejects(db, "UPDATE inbox_items SET status='done' WHERE external_id='a'");
    rejects(db, "UPDATE inbox_items SET converted_kind='purchase' WHERE external_id='a'");
    rejects(db, "UPDATE inbox_items SET handled_by='x' WHERE external_id='a'");
    accepts(db, "UPDATE inbox_items SET status='converted',converted_kind='order',handled_by='x',handled_at=? WHERE external_id='a'", [now]);
    const bytes = new Uint8Array([1, 2, 3]);
    accepts(db, 'INSERT INTO inbox_files(sha256,size,content) VALUES(?,?,?)', [sha('a'), 3, bytes]);
    rejects(db, 'INSERT INTO inbox_files(sha256,size,content) VALUES(?,?,?)', [sha('b'), 4, bytes]);
    rejects(db, 'INSERT INTO inbox_files(sha256,size,content) VALUES(?,?,?)', ['not-a-hash', 3, bytes]);
    rejects(db, 'INSERT INTO inbox_files(sha256,size,content) VALUES(?,?,?)', [sha('c'), 3, '不是二进制'], /cannot store TEXT value in BLOB column/);
  });
});
