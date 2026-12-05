// 删账号以后的助手数据（manager.purgeRemovedAccounts，每日清理调）：账号库里已经没有的账号，名下的对话（连消息、附件、
// 确认卡片、运行记录）、长期记忆、按账号的设置一起清掉，清之前拍删除前快照，传到 DeepSeek 的附件跟着删、删不成下次再试；
// 在册账号的一样不碰，审计留着；账号清单是空的不清；一个账号清不掉不拖累别的，7 天内不再试；核外键只核助手的表、每个账号一次。
// 内存库或临时目录、虚构数据，DeepSeek 的删除接口换成记录调用的替身。
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, count } from '../../core/server/index.js';
import { deleteThreadRows } from '../server/conversation.js';
import { assistantFixture } from '../../../tests/support/assistant-fixture.js';
import { actor, pageActor } from '../../../tests/support/actor-fixture.js';

const gone = pageActor({ id: 'fictional-removed-account', name: '虚构已删账号', permissions: ['business:edit'], role: 'admin' as const });
const now = '2026-12-01T00:00:00.000Z';
/** 账号清单里只有 actor 一个在册账号 */
const onlyActor = { accounts: { listAccounts: () => [{ id: actor.id, name: actor.name, level: '管理员', disabled: false }] } };
type Fixture = ReturnType<typeof assistantFixture>;
/** 引用会话那一串的助手表：删会话后只核这几张（下面一条测试从库结构查出来对上） */
const threadChildTables = ['assistant_attachments', 'assistant_message_attachments', 'assistant_messages', 'assistant_previews', 'assistant_runs'];

/** 给一个账号造一套助手数据：一个会话（一条带附件、传过 DeepSeek 的消息，一张卡片，一次运行）、一条记忆、一项设置 */
function seed(f: Fixture, who: typeof actor, fileId: string, files: unknown = undefined) {
  const thread = f.manager.create(who).id,
    messageId = randomUUID(),
    attachmentId = randomUUID();
  const db = f.store.db;
  db.prepare(
    'INSERT INTO assistant_attachments(id,thread_id,user_id,upload_id,name,size,mime,kind,sha256,metadata,bytes,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
  ).run(attachmentId, thread, who.id, randomUUID(), '虚构.pdf', 4, 'application/pdf', 'pdf', 'f'.repeat(64), '{}', Buffer.from('虚构'), now);
  const turn = { turn: { files: files ?? { [fileId]: { name: '虚构.pdf', attachmentId, expiresAt: Date.now() + 60_000 } } } };
  db.prepare('INSERT INTO assistant_messages(id,thread_id,role,text,document,created_at) VALUES(?,?,?,?,?,?)').run(
    messageId,
    thread,
    'user',
    '虚构的一句话',
    JSON.stringify(turn),
    now,
  );
  db.prepare('INSERT INTO assistant_message_attachments(message_id,attachment_id) VALUES(?,?)').run(messageId, attachmentId);
  db.prepare(
    'INSERT INTO assistant_previews(id,thread_id,user_id,session_binding,expires_at,digest,document,result) VALUES(?,?,?,?,?,?,?,NULL)',
  ).run(randomUUID(), thread, who.id, 'binding', Date.now() + 60_000, 'digest', '{}');
  db.prepare('INSERT INTO assistant_runs(id,thread_id,user_id,state,document,created_at) VALUES(?,?,?,?,?,?)').run(
    randomUUID(),
    thread,
    who.id,
    'completed',
    '{}',
    now,
  );
  f.manager.registry.memory.add(who.id, '虚构偏好：' + who.name, 'manual');
  f.manager.registry.memory.setAutoSave(who.id, false);
  return thread;
}

/** 一个账号名下各表还剩几行 */
function left(f: Fixture, userId: string) {
  const db = f.store.db;
  return {
    threads: count(db, 'SELECT count(*) AS n FROM assistant_threads WHERE user_id=?', userId),
    messages: count(db, 'SELECT count(*) AS n FROM assistant_messages m JOIN assistant_threads t ON t.id=m.thread_id WHERE t.user_id=?', userId),
    attachments: count(db, 'SELECT count(*) AS n FROM assistant_attachments WHERE user_id=?', userId),
    previews: count(db, 'SELECT count(*) AS n FROM assistant_previews WHERE user_id=?', userId),
    runs: count(db, 'SELECT count(*) AS n FROM assistant_runs WHERE user_id=?', userId),
    memories: f.manager.registry.memory.list(userId).length,
    autoSave: f.manager.registry.memory.autoSave(userId),
  };
}
const full = { threads: 1, messages: 1, attachments: 1, previews: 1, runs: 1, memories: 1, autoSave: false };
const empty = { threads: 0, messages: 0, attachments: 0, previews: 0, runs: 0, memories: 0, autoSave: true };
/** 等排着队的 DeepSeek 文件删除都办完（deleteRemoteFiles 接在队尾） */
const remoteSettled = (f: Fixture) => f.manager.deleteRemoteFiles(actor);
/** 收起日志，返回记下的每一行 */
function captured(t: TestContext, method: 'warn' | 'error') {
  const lines: string[] = [];
  t.mock.method(console, method, (...args: unknown[]) => void lines.push(args.map(String).join(' ')));
  return lines;
}

test('账号库里没有了的账号：对话、附件、记忆、设置一起清掉，DeepSeek 上的附件跟着删；在册账号的一样不碰，审计留着', async () => {
  const f = assistantFixture([], { deps: onlyActor });
  const removed: string[] = [];
  f.settings.deleteFile = async (fileId) => void removed.push(fileId);
  try {
    seed(f, actor, 'file-live');
    seed(f, gone, 'file-gone');
    const audit = count(f.store.db, 'SELECT count(*) AS n FROM assistant_audit');
    assert.equal(f.manager.purgeRemovedAccounts(), 1, '清了一个账号');
    assert.deepEqual(left(f, gone.id), empty);
    assert.deepEqual(left(f, actor.id), full, '在册账号的不碰');
    assert.deepEqual(f.store.db.prepare('PRAGMA foreign_key_check').all(), []);
    await remoteSettled(f);
    assert.deepEqual(removed, ['file-gone'], '只删已删账号传上去的那份');
    assert.ok(count(f.store.db, 'SELECT count(*) AS n FROM assistant_audit') > audit, '审计只加不删');
    assert.equal(count(f.store.db, "SELECT count(*) AS n FROM assistant_audit WHERE tool='account.removed' AND user_id=?", gone.id), 1);
    assert.equal(f.manager.purgeRemovedAccounts(), 0, '第二天没有可清的');
  } finally {
    f.close();
  }
});

test('真有账号要清时先拍删除前快照；没有要清的不拍；快照拍不成这一轮整个不清，DeepSeek 上的照样重试', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'erp-account-cleanup-'));
  const f = assistantFixture([], { deps: onlyActor, store: new Store(join(dir, 'erp.sqlite')) });
  const snapshots = join(dir, 'snapshots');
  const removed: string[] = [];
  f.settings.deleteFile = async (fileId) => void removed.push(fileId);
  try {
    seed(f, actor, 'file-live');
    assert.equal(f.manager.purgeRemovedAccounts(), 0);
    assert.equal(existsSync(snapshots), false, '没有要清的不拍快照');
    // 快照目录的位置被一个文件占了：拍不成
    writeFileSync(snapshots, '虚构：占住快照目录');
    const thread = seed(f, gone, 'file-gone');
    f.store.db
      .prepare("INSERT INTO assistant_audit(user_id,thread_id,tool,state,document,created_at) VALUES(?,?,'attachments.remote','pending',?,?)")
      .run(gone.id, thread, JSON.stringify({ fileIds: ['file-earlier'] }), new Date().toISOString());
    assert.throws(() => f.manager.purgeRemovedAccounts(), /快照/);
    assert.deepEqual(left(f, gone.id), full, '一样都没删');
    await remoteSettled(f);
    assert.deepEqual(removed, ['file-earlier'], '以前记下没删成的照样重试');
    rmSync(snapshots);
    assert.equal(f.manager.purgeRemovedAccounts(), 1);
    assert.ok(readdirSync(snapshots).some((n) => n.includes('assistant-account-cleanup')), '删之前留了快照');
    assert.deepEqual(left(f, gone.id), empty);
  } finally {
    f.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('账号清单是空的（多半是账号库换了或读错了）：谁的都不清，记一行警告', (t) => {
  const warned = captured(t, 'warn');
  const f = assistantFixture([], { deps: { accounts: { listAccounts: () => [] } } });
  try {
    seed(f, gone, 'file-gone');
    assert.equal(f.manager.purgeRemovedAccounts(), 0);
    assert.deepEqual(left(f, gone.id), full);
    assert.match(warned.join('\n'), /账号清单是空的/);
  } finally {
    f.close();
  }
});

test('一个账号清不掉（他的消息里存的文件编号读不出来）：记日志、他的东西原样留着，别的已删账号照清', (t) => {
  const errors = captured(t, 'error');
  const broken = pageActor({ ...gone, id: 'fictional-broken-account', name: '虚构坏数据账号' });
  const f = assistantFixture([], { deps: onlyActor });
  try {
    seed(f, broken, 'file-broken', { 'file-broken': '虚构：不是文件记录' });
    seed(f, gone, 'file-gone');
    assert.equal(f.manager.purgeRemovedAccounts(), 1);
    assert.deepEqual(left(f, gone.id), empty);
    assert.deepEqual(left(f, broken.id), full, '业务库退回，设置库的设置也没删');
    assert.match(errors.join('\n'), /fictional-broken-account/);
  } finally {
    f.close();
  }
});

test('DeepSeek 上的附件删不成（断网、没填密钥）：本地照清，下一次每日清理再试', async () => {
  const f = assistantFixture([], { deps: onlyActor });
  let online = false;
  const removed: string[] = [];
  f.settings.deleteFile = async (fileId) => {
    if (!online) throw new Error('虚构：连不上');
    removed.push(fileId);
  };
  try {
    seed(f, gone, 'file-retry');
    assert.equal(f.manager.purgeRemovedAccounts(), 1);
    await remoteSettled(f);
    assert.deepEqual(removed, []);
    assert.deepEqual(left(f, gone.id), empty, '本地不等远端');
    online = true;
    assert.equal(f.manager.purgeRemovedAccounts(), 0);
    await remoteSettled(f);
    assert.deepEqual(removed, ['file-retry']);
  } finally {
    f.close();
  }
});

test('正在回复的会话这次不清，等下一次；只有记忆或只有设置的账号也认得出来', () => {
  const f = assistantFixture([], { deps: onlyActor });
  try {
    const thread = seed(f, gone, 'file-busy');
    f.manager.conversations.busy.set(thread, new AbortController());
    f.manager.registry.memory.add('fictional-memory-only', '只有记忆', 'manual');
    f.manager.registry.memory.setAutoSave('fictional-setting-only', false);
    assert.equal(f.manager.purgeRemovedAccounts(), 2, '只有记忆的、只有设置的各算一个');
    assert.equal(left(f, gone.id).threads, 1, '正在回复的会话留着');
    assert.equal(f.manager.registry.memory.list('fictional-memory-only').length, 0);
    assert.equal(f.manager.registry.memory.autoSave('fictional-setting-only'), true);
    f.manager.conversations.busy.delete(thread);
    assert.equal(f.manager.purgeRemovedAccounts(), 1);
    assert.deepEqual(left(f, gone.id), empty);
  } finally {
    f.close();
  }
});

test('一直清不掉的账号：记一次错误，7 天内不再试（也就不为它天天拍快照）；过了 7 天再试一次', (t) => {
  const errors = captured(t, 'error');
  /** 记了几次“没清掉”（读坏数据那一步自己另记一行，不算） */
  const tries = () => errors.filter((line) => line.includes('助手数据没清掉')).length;
  const dir = mkdtempSync(join(tmpdir(), 'erp-account-cleanup-'));
  const f = assistantFixture([], { deps: onlyActor, store: new Store(join(dir, 'erp.sqlite')) });
  const snapshots = join(dir, 'snapshots');
  try {
    seed(f, gone, 'file-broken', { 'file-broken': '虚构：不是文件记录' });
    assert.equal(f.manager.purgeRemovedAccounts(), 0);
    assert.ok(existsSync(snapshots), '第一次真要清，拍了快照');
    assert.equal(tries(), 1);
    rmSync(snapshots, { recursive: true, force: true });
    assert.equal(f.manager.purgeRemovedAccounts(), 0);
    assert.equal(existsSync(snapshots), false, '第二天只剩清不掉的账号：不拍快照');
    assert.equal(tries(), 1, '不再天天记错误');
    assert.deepEqual(left(f, gone.id), full);
    f.store.db.prepare("UPDATE assistant_audit SET created_at=? WHERE tool='account.removed'").run(new Date(Date.now() - 8 * 86_400_000).toISOString());
    assert.equal(f.manager.purgeRemovedAccounts(), 0);
    assert.equal(tries(), 2, '过了 7 天再试一次');
  } finally {
    f.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('核对外键只核助手的表、每个账号核一次：别的模块的表里有坏引用也不挡删会话和清账号', (t) => {
  const f = assistantFixture([], { deps: onlyActor });
  try {
    const db = f.store.db;
    db.exec('CREATE TABLE fictional_parent(id TEXT PRIMARY KEY); CREATE TABLE fictional_child(parent TEXT REFERENCES fictional_parent(id));');
    db.exec("PRAGMA foreign_keys=OFF; INSERT INTO fictional_child VALUES('虚构：不存在'); PRAGMA foreign_keys=ON;");
    const own = seed(f, actor, 'file-own');
    f.manager.conversations.removeThread(own, actor);
    assert.equal(left(f, actor.id).threads, 0, '删自己的会话不受别的表牵连');
    seed(f, gone, 'file-gone-1');
    seed(f, gone, 'file-gone-2');
    const checks: string[] = [];
    const prepare = db.prepare.bind(db);
    t.mock.method(db, 'prepare', (sql: string) => {
      if (sql.includes('foreign_key_check')) checks.push(sql);
      return prepare(sql);
    });
    assert.equal(f.manager.purgeRemovedAccounts(), 1);
    assert.deepEqual(left(f, gone.id), empty);
    assert.deepEqual(
      checks,
      threadChildTables.map((name) => `PRAGMA foreign_key_check(${name})`),
      '两个会话删完只核一轮，每张有外键的助手表各一次',
    );
  } finally {
    f.close();
  }
});

test('引用助手表的只有助手自己的表（所以删会话只核这几张就够）', () => {
  const f = assistantFixture();
  try {
    const found = f.store.db
      .prepare(
        "SELECT DISTINCT m.name AS name FROM sqlite_schema m, pragma_foreign_key_list(m.name) k WHERE m.type='table' AND k.\"table\" LIKE 'assistant\\_%' ESCAPE '\\' ORDER BY m.name",
      )
      .all()
      .map((r) => String(r.name));
    assert.deepEqual(found, threadChildTables);
  } finally {
    f.close();
  }
});

/** 删账号清理在审计里记了几条 completed、几条 failed */
const removals = (f: Fixture, userId: string) => ({
  completed: count(f.store.db, "SELECT count(*) AS n FROM assistant_audit WHERE tool='account.removed' AND state='completed' AND user_id=?", userId),
  failed: count(f.store.db, "SELECT count(*) AS n FROM assistant_audit WHERE tool='account.removed' AND state='failed' AND user_id=?", userId),
});

test('清不掉的账号连失败审计也写不进时：记日志，别的已删账号照清，不中断这一轮', (t) => {
  const errors = captured(t, 'error');
  const broken = pageActor({ ...gone, id: 'fictional-broken-account', name: '虚构坏数据账号' });
  const f = assistantFixture([], { deps: onlyActor });
  try {
    seed(f, broken, 'file-broken', { 'file-broken': '虚构：不是文件记录' });
    seed(f, gone, 'file-gone');
    f.store.db.exec(
      "CREATE TEMP TRIGGER fictional_no_failed BEFORE INSERT ON assistant_audit WHEN NEW.state='failed' BEGIN SELECT RAISE(ABORT, '虚构：审计写不进'); END;",
    );
    assert.equal(f.manager.purgeRemovedAccounts(), 1);
    assert.deepEqual(left(f, gone.id), empty, '排在后面的已删账号照清');
    assert.deepEqual(left(f, broken.id), full);
    assert.match(errors.join('\n'), /虚构：审计写不进/);
  } finally {
    f.close();
  }
});

test('业务库那边清完、只有删设置失败：审计只记一条 failed，不和 completed 并存；下次再试清掉设置', (t) => {
  captured(t, 'error');
  const f = assistantFixture([], { deps: onlyActor });
  try {
    seed(f, gone, 'file-gone');
    const settings = f.manager.registry.accountSettings;
    const forget = t.mock.method(settings, 'forgetAccount', () => {
      throw new Error('虚构：设置库写不进');
    });
    assert.equal(f.manager.purgeRemovedAccounts(), 0);
    assert.deepEqual(removals(f, gone.id), { completed: 0, failed: 1 });
    assert.equal(left(f, gone.id).autoSave, false, '设置还在');
    forget.mock.restore();
    f.store.db.prepare("UPDATE assistant_audit SET created_at=? WHERE tool='account.removed'").run(new Date(Date.now() - 8 * 86_400_000).toISOString());
    assert.equal(f.manager.purgeRemovedAccounts(), 1);
    assert.deepEqual(left(f, gone.id), empty);
    assert.deepEqual(removals(f, gone.id), { completed: 1, failed: 1 });
  } finally {
    f.close();
  }
});

test('时钟往回拨过（失败审计记在“将来”）：不多等，这次就再试', (t) => {
  captured(t, 'error');
  const f = assistantFixture([], { deps: onlyActor });
  try {
    seed(f, gone, 'file-gone');
    f.store.db
      .prepare("INSERT INTO assistant_audit(user_id,thread_id,tool,state,document,created_at) VALUES(?,NULL,'account.removed','failed','{}',?)")
      .run(gone.id, new Date(Date.now() + 3 * 86_400_000).toISOString());
    assert.equal(f.manager.purgeRemovedAccounts(), 1);
    assert.deepEqual(left(f, gone.id), empty);
  } finally {
    f.close();
  }
});

test('删一个会话的整套（记下远端文件、删消息附件关联、消息、附件、卡片、运行记录和会话）只有一份：删会话和清账号都用它', () => {
  const f = assistantFixture();
  try {
    const thread = seed(f, actor, 'file-shared');
    deleteThreadRows(f.store, actor.id, [thread]);
    assert.deepEqual({ ...left(f, actor.id), memories: 0, autoSave: true }, empty);
    assert.equal(
      count(f.store.db, "SELECT count(*) AS n FROM assistant_audit WHERE tool='attachments.remote' AND state='pending' AND thread_id=?", thread),
      1,
      '传到 DeepSeek 的那份记下了',
    );
  } finally {
    f.close();
  }
});
