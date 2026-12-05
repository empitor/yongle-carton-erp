import type { DatabaseSync } from 'node:sqlite';
import { MIB } from '../shared/index.js';
import { applySessionPragmas } from '../server/storage/sqlite/connection.js';
import { pragmaInteger } from '../server/storage/sqlite/sql.js';
import { SCHEMA_APPLICATION_ID } from './version.js';

/** 页缓存 64MB（负数表示按 KB 算）。默认只有 2MB，全量余额这类查询会反复读盘。 */
const CACHE_SIZE_KB = 65536;
/** -wal 文件在检查点之后最多留 64MB，初始化、永久删除这类大事务撑大的会缩回来。 */
const JOURNAL_SIZE_LIMIT_MB = 64;
const JOURNAL_SIZE_LIMIT = JOURNAL_SIZE_LIMIT_MB * MIB;

/**
 * 建库时设一次、写进文件里的设置，在建第一张表之前、事务之外执行。顺序不能换：
 * 1. auto_vacuum=INCREMENTAL：只能在文件头写出去之前设，之后要改得整库 VACUUM；
 * 2. application_id：会把文件头写出去，所以排在 auto_vacuum 后面；
 * 3. WAL：先开 WAL 再设 auto_vacuum 不生效，所以排最后。
 */
export function applyCreationPragmas(db: DatabaseSync) {
  db.exec('PRAGMA auto_vacuum=INCREMENTAL');
  // 文件头已经写出去的空文件（比如上次建库中途断掉）：库里还没有表，VACUUM 一次让设置生效
  if (pragmaInteger(db, 'auto_vacuum') !== 2) db.exec('VACUUM');
  if (pragmaInteger(db, 'auto_vacuum') !== 2) throw new Error('auto_vacuum 没有设成 INCREMENTAL');
  db.exec(`PRAGMA application_id=${SCHEMA_APPLICATION_ID}`);
  db.exec('PRAGMA journal_mode=WAL');
}

/**
 * 每次打开连接都要设的。WAL 记在文件里，但恢复出来的快照（VACUUM INTO 的结果）不是 WAL，所以每次都设一遍；
 * 内存库没有 WAL，这一句对它不起作用也不报错。synchronous 显式写 FULL，不依赖编译时的默认值。
 */
export function applyConnectionPragmas(db: DatabaseSync) {
  applySessionPragmas(db);
  db.exec(
    `PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA cache_size=-${CACHE_SIZE_KB}; PRAGMA journal_size_limit=${JOURNAL_SIZE_LIMIT};`,
  );
}

/** 这个连接现在能不能做整理：开着、没在事务里（事务里做会混进别人的事务） */
const idle = (db: DatabaseSync) => db.isOpen && !db.isTransaction;

/**
 * 让查询计划用上统计信息（全项目不手工跑 ANALYZE）：
 * - 打开已有的库时查一遍全部表（0x10002），只对行数变化大的表重新统计；
 * - 关闭连接前、服务运行中每天再跑一次普通的 optimize，只看这个连接查询过的表。
 * 统计失败不影响业务，所以不抛错。
 */
export function optimizeDatabase(db: DatabaseSync, allTables = false) {
  try {
    if (idle(db)) db.exec(allTables ? 'PRAGMA optimize=0x10002' : 'PRAGMA optimize');
  } catch {
    /* 统计信息只影响查询快慢 */
  }
}

/**
 * 空间回收的一段：最多还 512 页，4KB 一页时是 2MB，一段几毫秒（100MB 空闲页约 50 段），
 * 段间让出事件循环，请求最多等一段。段大小写在语句里（SQL 只写整句）。
 */
const RECLAIM_STEP_SQL = 'PRAGMA incremental_vacuum(512)';

/**
 * 把删掉数据后空出来的空间还给磁盘，返回还了多少页。
 * 建库时设的是 auto_vacuum=INCREMENTAL：删除只把页记成空闲，文件不会自己变小，要有人跑 incremental_vacuum 才还。
 * 作为每日清理的一项跑（server/index.ts 装配，定时见 modules/core/server/backup/cleanup.ts）。
 * node:sqlite 是同步的，一次还完这段时间所有请求都要等，所以分小段还（每段见 RECLAIM_STEP_SQL），段间让出事件循环；
 * 每段前看一眼连接：关了或正开着事务（助手执行方案时保存点会跨着 await 开着）就停下，剩下的留到下一次。
 * 还过页的做一次不等人的检查点：WAL 模式下文件要到检查点才真的变小。
 * 内存库、没有空闲页的库直接返回 0；中途失败不影响业务，返回失败前已经还了的页数。
 */
export async function reclaimSpace(db: DatabaseSync) {
  let reclaimed = 0;
  try {
    // 内存库没有文件，database_list 里主库的文件名是空的
    if (!db.prepare('PRAGMA database_list').all().some((row) => row.name === 'main' && row.file)) return 0;
    let free = pragmaInteger(db, 'freelist_count');
    while (free > 0 && idle(db)) {
      db.exec(RECLAIM_STEP_SQL);
      const left = pragmaInteger(db, 'freelist_count');
      // 不是 INCREMENTAL 的文件这一句什么也不做，不空转
      if (left >= free) break;
      reclaimed += free - left;
      free = left;
      // 最后一段之后也让一次：检查点单独占一段，不和最后一段连着
      await new Promise((resume) => setImmediate(resume));
    }
  } catch {
    /* 空间没还完只是文件大一些，下次再试 */
  }
  try {
    if (reclaimed > 0 && idle(db)) db.exec('PRAGMA wal_checkpoint(PASSIVE)');
  } catch {
    /* 这次检查点没做成，文件等下一次检查点再变小 */
  }
  return reclaimed;
}
