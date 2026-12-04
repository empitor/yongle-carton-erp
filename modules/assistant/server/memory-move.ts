import { rows } from '../schema/rows.js';
// 只管：一次性把长期记忆从助手设置库第 2 版搬进业务库（业务库第 29 步建的空表）。助手打开设置库之前调（tool-registry.ts），
// 搬完由设置库第 3 步删旧表（schema/tools.ts）。两个库不能在一个事务里，所以先抄后删、可以无限次重跑：
// - 设置库正好是第 2 版、旧表里有行才搬；按原编号逐行写进业务库（老回复下面的“忘掉”按编号指过去），在业务库一个事务里写完逐行核对。
// - 上次搬完没来得及升设置库（断电、出错）：业务库里已有同编号且整行一样的跳过。
// - 同编号但内容不一样（只可能是有人手工拷过库文件）：不搬、不升设置库，报错转人工，不猜哪份对。
// 拿旧备份恢复（设置库回到第 2 版、业务库没有这些记忆）时启动再搬一次，记忆回到备份那时。
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { VersionedSqliteError, inSavepoint, many, one, type Store } from '../../core/server/index.js';
import { errorMessage } from '../../core/shared/index.js';
import { TOOL_SETTINGS_MEMORY_DROPPED } from '../schema/tools.js';

/** 还放着记忆的设置库版本 */
const VERSION_WITH_MEMORIES = TOOL_SETTINGS_MEMORY_DROPPED - 1;
const memoryRow = rows.assistant_memories;
type MemoryRow = z.infer<typeof memoryRow>;
const columns = 'id,user_id,content,source,created_at,updated_at,used_at,use_count';
const sameRow = (a: MemoryRow, b: MemoryRow) =>
  a.id === b.id &&
  a.user_id === b.user_id &&
  a.content === b.content &&
  a.source === b.source &&
  a.created_at === b.created_at &&
  a.updated_at === b.updated_at &&
  a.used_at === b.used_at &&
  a.use_count === b.use_count;

/** 设置库被别的连接占着时最多等多久（毫秒），和 openVersionedSqlite 默认的一样 */
const BUSY_TIMEOUT_MS = 5000;

/**
 * 看一眼设置库：正好第 2 版时读出全部旧记忆（按编号），别的情况一条也不读。只读不写，但用读写连接打开：
 * 上次写到一半断电留下的日志（-journal）只有读写连接能退回，只读连接连版本号都读不出来。文件不在就不打开（不凭空建库）。
 * 第 2 版的库一定有这张表（基线快照 tests/fixtures/config-db/assistant-tools-v2.sql）。
 * 打不开、读不出（文件坏了、被占着、表被人删了）都停下报错，不能当成没有记忆：那样接着升到第 3 版就把没搬的旧表删了。
 */
function oldMemories(file: string): MemoryRow[] {
  if (file === ':memory:' || !existsSync(file)) return [];
  try {
    const db = new DatabaseSync(file, { timeout: BUSY_TIMEOUT_MS });
    try {
      const version = one(db, z.object({ user_version: z.number().int() }), 'PRAGMA user_version')?.user_version;
      if (version !== VERSION_WITH_MEMORIES) return [];
      return many(db, memoryRow, `SELECT ${columns} FROM assistant_memories ORDER BY id`);
    } finally {
      db.close();
    }
  } catch (error) {
    throw new VersionedSqliteError(
      `助手工具设置库不能打开，长期记忆没有搬进业务库（${errorMessage(error)}）。文件被别的程序占用就关掉它稍后再启动；` +
        `文件坏了请从备份恢复。设置库和业务库都没有改动。\n文件：${file}`,
    );
  }
}

/** 搬一次，返回这次新写进业务库的条数（已经在的不算）。对不上抛 VersionedSqliteError，启动停下、两边都不动。 */
export function moveMemoriesIntoStore(file: string, store: Store) {
  const old = oldMemories(file);
  if (!old.length) return 0;
  return inSavepoint(store.db, () => {
    const insert = store.db.prepare(`INSERT INTO assistant_memories(${columns}) VALUES(?,?,?,?,?,?,?,?)`);
    const read = (id: number) => one(store.db, memoryRow, `SELECT ${columns} FROM assistant_memories WHERE id=?`, id);
    let moved = 0,
      conflicts = 0;
    for (const m of old) {
      const there = read(m.id);
      if (there) {
        if (!sameRow(there, m)) conflicts++;
        continue;
      }
      insert.run(m.id, m.user_id, m.content, m.source, m.created_at, m.updated_at, m.used_at, m.use_count);
      moved++;
    }
    if (conflicts)
      throw new VersionedSqliteError(
        `助手工具设置库的长期记忆搬不进业务库：有 ${conflicts} 条和业务库里同编号的记忆内容不一样（可能有人手工拷过库文件），` +
          `两边都没有改动。请先核对这两个文件里的 assistant_memories 表，保留要的那份后再启动。\n设置库：${file}`,
      );
    const wrong = old.filter((m) => {
      const there = read(m.id);
      return !there || !sameRow(there, m);
    }).length;
    if (wrong)
      throw new VersionedSqliteError(`助手工具设置库的长期记忆搬进业务库后核对不上（${wrong} 条），已退回，两边都没有改动。\n设置库：${file}`);
    return moved;
  });
}
