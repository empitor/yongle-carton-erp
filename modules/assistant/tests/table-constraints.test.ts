// 助手的表：对话、消息、运行、确认卡片、审计与附件表的条件型数据库约束。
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

test('助手的表：对话和消息的内容是 JSON，卡片过期时间不为负，工具和状态不为空，附件有大小、摘要是 64 位十六进制', () => {
  withBusinessDb((db) => {
    const thread = 'INSERT INTO assistant_threads(id,user_id,title,created_at,updated_at,document) VALUES(?,?,?,?,?,?)';
    accepts(db, thread, ['t-1', 'x', '虚构对话', now, now, '{}']);
    rejects(db, thread, ['t-2', 'x', '虚构对话', now, now, '[]']);
    const message = 'INSERT INTO assistant_messages(id,thread_id,role,created_at,text,document) VALUES(?,?,?,?,?,?)';
    accepts(db, message, ['msg-1', 't-1', 'assistant', now, '虚构', '{}']);
    rejects(db, message, ['msg-2', 't-1', 'user', now, '虚构', '{bad']);
    const run = 'INSERT INTO assistant_runs(id,thread_id,user_id,state,created_at,document) VALUES(?,?,?,?,?,?)';
    accepts(db, run, ['r-1', 't-1', 'x', 'running', now, '{}']);
    const preview = 'INSERT INTO assistant_previews(id,thread_id,user_id,session_binding,expires_at,digest,document,result) VALUES(?,?,?,?,?,?,?,?)';
    accepts(db, preview, ['p-1', 't-1', 'x', 's', Date.now() + 60000, 'd', '{}', null]);
    accepts(db, "UPDATE assistant_previews SET expires_at=0 WHERE id='p-1'");
    accepts(db, "UPDATE assistant_previews SET result='null' WHERE id='p-1'");
    rejects(db, "UPDATE assistant_previews SET expires_at=-1 WHERE id='p-1'");
    rejects(db, "UPDATE assistant_previews SET result='{bad' WHERE id='p-1'");
    const logged = 'INSERT INTO assistant_audit(user_id,thread_id,tool,state,created_at,document) VALUES(?,?,?,?,?,?)';
    accepts(db, logged, ['x', 't-1', '以后新加的工具', '以后新加的状态', now, '{}']);
    rejects(db, logged, ['x', 't-1', '', 'executed', now, '{}']);
    rejects(db, logged, ['x', 't-1', 'records.get', '', now, '{}']);
    const attachment =
      'INSERT INTO assistant_attachments(id,thread_id,user_id,upload_id,name,size,mime,kind,sha256,created_at,metadata) VALUES(?,?,?,?,?,?,?,?,?,?,?)';
    accepts(db, attachment, ['a-1', 't-1', 'x', 'u-1', '虚构.txt', 4, 'text/plain', 'text', sha('f'), now, '{}']);
    rejects(db, attachment, ['a-2', 't-1', 'x', 'u-2', '虚构.txt', 0, 'text/plain', 'text', sha('f'), now, '{}']);
    rejects(db, attachment, ['a-2', 't-1', 'x', 'u-2', '虚构.txt', 4, 'text/plain', 'text', 'fictional-hash', now, '{}']);
    rejects(db, attachment, ['a-2', 't-1', 'x', 'u-2', '虚构.txt', 4, 'text/plain', 'text', sha('f'), now, '{bad']);
  });
});
