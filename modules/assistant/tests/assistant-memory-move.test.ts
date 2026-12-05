// 长期记忆从助手设置库第 2 版搬进业务库（memory-move.ts，助手打开设置库之前搬，设置库第 3 版删旧表）：
// 正常搬、中途断了重跑、对不上就停、拿旧备份恢复后再搬一次。临时目录里的设置库文件和内存业务库，数据都是虚构的。
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store, VersionedSqliteError } from '../../core/server/index.js';
import { AssistantToolRegistry } from '../server/tool-registry.js';
import { moveMemoriesIntoStore } from '../server/memory-move.js';
import { CONFIG_BASELINE_DIRECTORY } from '../../../scripts/config-db-dump.js';
import { quietLog, readDb, snapshotDir, snapshotNames, tableRows, userVersion } from '../../../tests/support/config-db-fixture.js';
import { rowsOf } from '../../../tests/support/schema-fixture.js';

const baseline = readFileSync(join(CONFIG_BASELINE_DIRECTORY, 'assistant-tools-v2.sql'), 'utf8');
const made = '2026-11-01T00:00:00.000Z';
/** 第 2 版设置库里的三条虚构记忆（编号故意不连续：老回复里的“忘掉”按编号指过去）和两项按账号的设置 */
const oldMemories = [
  { id: 3, user_id: 'fictional-a', content: '虚构客户甲以后都按含税', source: 'assistant', created_at: made, updated_at: made, used_at: null, use_count: 0 },
  { id: 7, user_id: 'fictional-a', content: '回答简短', source: 'manual', created_at: made, updated_at: '2026-11-02T00:00:00.000Z', used_at: '2026-11-03T00:00:00.000Z', use_count: 4 },
  { id: 9, user_id: 'fictional-b', content: '虚构同事乙的偏好', source: 'manual', created_at: made, updated_at: made, used_at: null, use_count: 0 },
];
const oldSettings = [
  { user_id: 'fictional-a', name: 'memory.autoSave', value: 'off', updated_at: made },
  { user_id: 'fictional-b', name: 'assistant.thinking', value: 'high', updated_at: made },
];

/** 临时目录里造一个第 2 版的助手设置库（基线快照 + 虚构的记忆和设置） */
function v2Workspace(memories = oldMemories) {
  const dir = mkdtempSync(join(tmpdir(), 'erp-memory-move-'));
  const file = join(dir, 'tools.sqlite');
  const db = new DatabaseSync(file);
  try {
    db.exec(baseline);
    const memory = db.prepare(
      'INSERT INTO assistant_memories(id,user_id,content,source,created_at,updated_at,used_at,use_count) VALUES(?,?,?,?,?,?,?,?)',
    );
    for (const m of memories) memory.run(m.id, m.user_id, m.content, m.source, m.created_at, m.updated_at, m.used_at, m.use_count);
    const setting = db.prepare('INSERT INTO assistant_account_settings(user_id,name,value,updated_at) VALUES(?,?,?,?)');
    for (const s of oldSettings) setting.run(s.user_id, s.name, s.value, s.updated_at);
  } finally {
    db.close();
  }
  // Windows 上杀毒扫描会短暂占住刚建的 SQLite 文件，删目录要重试几次
  return { dir, file, done: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }) };
}
const hasMemoryTable = (file: string) =>
  readDb(file, (db) => db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name='assistant_memories'").get()?.n) === 1;
const businessMemories = (store: Store) => rowsOf(store.db, 'assistant_memories');

function openRegistry(t: TestContext, store: Store, file: string) {
  quietLog(t);
  return new AssistantToolRegistry(store, file);
}

test('正常搬：记忆按原编号逐行进业务库，设置库升到第 3 版、旧表删掉，按账号的设置留在设置库；升级前备份里还有搬之前的记忆', (t) => {
  const w = v2Workspace(),
    store = new Store(':memory:');
  try {
    const registry = openRegistry(t, store, w.file);
    try {
      assert.deepEqual(businessMemories(store), oldMemories, '编号、内容、来源、时间、用到次数原样');
      assert.deepEqual(registry.memory.list('fictional-a').map((m) => m.id), [7, 3], '读的是业务库');
      assert.equal(registry.memory.autoSave('fictional-a'), false, '自动记忆开关还在设置库');
      const added = registry.memory.add('fictional-a', '虚构新记的一条', 'manual').memory;
      assert.ok(added.id > 9, '新记的编号接在搬来的后面');
    } finally {
      registry.close();
    }
    assert.equal(userVersion(w.file), 3);
    assert.equal(hasMemoryTable(w.file), false, '设置库里的旧表删掉了');
    assert.deepEqual(tableRows(w.file, 'assistant_account_settings'), oldSettings);
    const [backup] = snapshotNames(w.file);
    assert.match(backup, /^tools-upgrade-v2-to-v3-/);
    assert.deepEqual(tableRows(join(snapshotDir(w.file), backup), 'assistant_memories'), oldMemories);
  } finally {
    store.close();
    w.done();
  }
});

test('重跑：搬完没来得及升设置库（还是第 2 版、旧表还有行），下次启动同编号同内容的跳过、不多出一份，再升第 3 版', (t) => {
  const w = v2Workspace(),
    store = new Store(':memory:');
  try {
    assert.equal(moveMemoriesIntoStore(w.file, store), 3);
    assert.equal(userVersion(w.file), 2, '只搬不升，模拟升级前断电');
    assert.equal(moveMemoriesIntoStore(w.file, store), 0, '再搬一次：都已经在了');
    openRegistry(t, store, w.file).close();
    assert.deepEqual(businessMemories(store), oldMemories);
    assert.equal(userVersion(w.file), 3);
    openRegistry(t, store, w.file).close();
    assert.deepEqual(businessMemories(store), oldMemories, '第 3 版不再搬');
  } finally {
    store.close();
    w.done();
  }
});

test('对不上就停：业务库里同编号的内容不一样，不搬、不升设置库，报错写明文件和条数；两边原样不动', (t) => {
  const w = v2Workspace(),
    store = new Store(':memory:');
  try {
    store.db
      .prepare('INSERT INTO assistant_memories(id,user_id,content,source,created_at,updated_at) VALUES(?,?,?,?,?,?)')
      .run(7, 'fictional-a', '手工拷进来的另一条', 'manual', made, made);
    const before = businessMemories(store),
      bytes = readFileSync(w.file);
    assert.throws(
      () => openRegistry(t, store, w.file),
      (e: unknown) =>
        e instanceof VersionedSqliteError &&
        e.message.includes(w.file) &&
        /1 条/.test(e.message) &&
        /长期记忆/.test(e.message),
    );
    assert.deepEqual(businessMemories(store), before, '业务库里一条也没多');
    assert.deepEqual(readFileSync(w.file), bytes, '设置库文件没动');
    assert.deepEqual(snapshotNames(w.file), [], '没开始升级');
  } finally {
    store.close();
    w.done();
  }
});

test('拿旧备份恢复：设置库回到第 2 版、业务库是搬之前的，启动时再搬一次，记忆回到备份那时', (t) => {
  const w = v2Workspace(),
    first = new Store(':memory:');
  try {
    const registry = openRegistry(t, first, w.file);
    registry.memory.add('fictional-a', '搬完以后新记的', 'manual');
    registry.close();
    // 恢复备份：设置库换成升级前那份（第 2 版），业务库是还没有记忆的那时候
    const [backup] = snapshotNames(w.file);
    const restored = join(w.dir, 'restored.sqlite');
    copyFileSync(join(snapshotDir(w.file), backup), restored);
    const old = new Store(':memory:');
    try {
      openRegistry(t, old, restored).close();
      assert.deepEqual(businessMemories(old), oldMemories, '搬完以后新记的不在备份里');
      assert.equal(userVersion(restored), 3);
    } finally {
      old.close();
    }
  } finally {
    first.close();
    w.done();
  }
});

/**
 * 模拟设置库写到一半断电：子进程在写事务里改了一大片（缓存很小，脏页先写进库文件）、删掉记忆表、改版本号，
 * 然后自己被杀掉，留下没写完的日志（tools.sqlite-journal）。
 */
function crashMidWrite(file: string) {
  const db = new DatabaseSync(file);
  try {
    db.exec('CREATE TABLE fictional_filler(v TEXT); BEGIN');
    const fill = db.prepare('INSERT INTO fictional_filler(v) VALUES(?)');
    for (let i = 0; i < 2000; i++) fill.run('虚构填充' + i + 'y'.repeat(200));
    db.exec('COMMIT');
  } finally {
    db.close();
  }
  const child = `const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(process.argv[1]);
    db.exec('PRAGMA synchronous=FULL; PRAGMA cache_size=5; BEGIN IMMEDIATE');
    db.exec("UPDATE fictional_filler SET v = v || 'x'; DROP TABLE assistant_memories; PRAGMA user_version=3");
    process.kill(process.pid, 'SIGKILL');`;
  spawnSync(process.execPath, ['-e', child, file]);
  assert.ok(existsSync(file + '-journal'), '留下了没写完的日志');
}

test('设置库上次写到一半断电（留着没写完的日志）：打开时先退回那半截，记忆照样搬过去', (t) => {
  const w = v2Workspace(),
    store = new Store(':memory:');
  try {
    crashMidWrite(w.file);
    openRegistry(t, store, w.file).close();
    assert.deepEqual(businessMemories(store), oldMemories);
    assert.equal(userVersion(w.file), 3);
  } finally {
    store.close();
    w.done();
  }
});

test('设置库文件坏了（不是数据库）：报错写明是哪个库、哪个文件，不当成没有记忆接着升级', (t) => {
  const w = v2Workspace(),
    store = new Store(':memory:');
  try {
    writeFileSync(w.file, '虚构：这不是一个数据库文件'.repeat(100));
    const bytes = readFileSync(w.file);
    assert.throws(
      () => openRegistry(t, store, w.file),
      (e: unknown) => e instanceof VersionedSqliteError && e.message.includes('助手工具设置库') && e.message.includes(w.file),
    );
    assert.deepEqual(readFileSync(w.file), bytes, '文件没动');
    assert.deepEqual(businessMemories(store), []);
  } finally {
    store.close();
    w.done();
  }
});

test('没什么可搬：设置库是新建的、第 2 版没有记忆、内存库，都直接打开', (t) => {
  const w = v2Workspace([]),
    store = new Store(':memory:');
  try {
    assert.equal(moveMemoriesIntoStore(w.file, store), 0);
    assert.equal(moveMemoriesIntoStore(join(w.dir, '还没有的.sqlite'), store), 0);
    assert.equal(moveMemoriesIntoStore(':memory:', store), 0);
    openRegistry(t, store, w.file).close();
    assert.equal(userVersion(w.file), 3);
    assert.deepEqual(businessMemories(store), []);
  } finally {
    store.close();
    w.done();
  }
});
