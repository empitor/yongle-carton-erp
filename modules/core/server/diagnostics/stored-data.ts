/**
 * 库里存的记录（单据内容、采购明细、库存品、订货单的到货安排、财务自己的 JSON 列……）：写之前核对能原样读回（exactlyStorable），
 * 读不出来时跳过那一条、待记出错记录。出口是 modules/core/server/index.ts 的 storedData。
 *
 * 跳过只认“这条记录本身的内容读不出来”一种（read 里抛 StoredDataError）；read 只读这条的内容，读出来以后的步骤出错照常抛。
 * - readOrSkip：总是跳过。财务补扫、财务列表逐行读自己存的 JSON 用。
 * - readListed：只在 skipUnreadable 里跳过，不在里面照常报错。只给人看的列表、汇总（今日、经营概况、采购单列表）整个包进
 *   skipUnreadable；读单张（详情、编辑）、写入和写入前的校验不包，读到坏的照常报错，不能悄悄少一张。
 * 跳过的记在进程里（每个库一份，不改表结构）：键是“种类:编号”，带上内容原文的 sha256。内容没变就不再重读、出错记录只记一次；
 * 在库里原处改好（版本号没变也算）内容就变了，下次再读，不用重启。重启后头一次碰上再试一次、再记一条。
 * 跳过的由下一个记出错记录的地方记进去（recordSkips：财务补扫、业务总览的今日和经营概况），谁先到谁记，每条只记一次。
 * 分页列表用 readablePage：已知读不出来的在 SQL 里排除，总数扣掉、这一页不少。
 * 体检不看这里记的（进程里的，重启就没了）：各主人逐条现读库里的内容（unreadable），改好就不再报。
 */
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { StoredDataError } from '../http/errors.js';
import { errorReason } from './problem-kinds.js';
import type { ProblemLog } from './problem-log.js';

export { exactlyStorable } from '../storage/sqlite/sql.js';

/**
 * 一条记录：种类（财务来源的种类，或“表.列”）、编号、内容原文；problem 是第一次读不出来时记进出错记录的那句话，
 * 写明是哪条、会怎样（列表、汇总里略过的用 listedProblem）
 */
export type StoredRecord = { kind: string; id: string; content: string; problem: string };
/** 跳过的一条：内容原文的 sha256、出错记录那句话、为什么读不出来、记没记进出错记录 */
type Skipped = { kind: string; id: string; digest: string; problem: string; error: StoredDataError; reported: boolean };

const skippedByDb = new WeakMap<DatabaseSync, Map<string, Skipped>>();
function skippedOf(db: DatabaseSync) {
  const known = skippedByDb.get(db) ?? new Map<string, Skipped>();
  skippedByDb.set(db, known);
  return known;
}
const digestOf = (content: string) => createHash('sha256').update(content).digest('hex');
const keyOf = (r: { kind: string; id: string }) => r.kind + ':' + r.id;

/** 列表、汇总里略过的那条在出错记录里的说法，label 写明是哪条（如“生产任务 SC-1（单据 12）的内容”） */
export const listedProblem = (label: string) => `${label}读不出来，页面上先略过它；请联系维护人员在库里改好。`;

/** 读一条：读出来返回结果；内容读不出来的记下跳过、返回 null（同一份内容已知读不出来的不再读） */
export function readOrSkip<T>(db: DatabaseSync, record: StoredRecord, read: () => T): T | null {
  const known = skippedOf(db),
    key = keyOf(record),
    before = known.get(key);
  // 摘要只在记过跳过时比：读得出来的照常读，不为每条都算一遍
  if (before && before.digest === digestOf(record.content)) return null;
  try {
    const value = read();
    if (before) known.delete(key);
    return value;
  } catch (error) {
    if (!(error instanceof StoredDataError)) throw error;
    const { kind, id, problem } = record;
    known.set(key, { kind, id, problem, digest: digestOf(record.content), error, reported: false });
    return null;
  }
}

/** 体检逐条现读用：内容读不出来（read 抛 StoredDataError）是 true，读得出来是 false，别的错照常抛。不记跳过 */
export function unreadable(read: () => unknown) {
  try {
    read();
    return false;
  } catch (error) {
    if (error instanceof StoredDataError) return true;
    throw error;
  }
}

/** 正在列只给人看的列表、汇总的库（skipUnreadable 里） */
const listing = new WeakSet<DatabaseSync>();

/** 在 list 里组装列表、汇总：readListed 读不出来的跳过。嵌套时只认最外层 */
export function skipUnreadable<T>(db: DatabaseSync, list: () => T): T {
  if (listing.has(db)) return list();
  listing.add(db);
  try {
    return list();
  } finally {
    listing.delete(db);
  }
}

/** 列表逐条组装时读一条：在 skipUnreadable 里同 readOrSkip；不在里面照常读，读不出来照常抛 */
export function readListed<T>(db: DatabaseSync, record: StoredRecord, read: () => T): T | null {
  return listing.has(db) ? readOrSkip(db, record, read) : read();
}

/**
 * 这几种里已经跳过、内容还是原样的（“种类:编号”），给 SQL 排除用。current 按键读出这些记录现在的内容；
 * 内容变了（改好了）或者记录没了的，不再算跳过，下次照常读。
 */
export function skippedKeys(
  db: DatabaseSync,
  kinds: readonly string[],
  current: (keys: string[]) => Pick<StoredRecord, 'kind' | 'id' | 'content'>[],
) {
  const known = skippedOf(db);
  const keys = [...known.values()].filter((s) => kinds.includes(s.kind)).map(keyOf);
  if (!keys.length) return [];
  const now = new Map(current(keys).map((r) => [keyOf(r), digestOf(r.content)]));
  const still: string[] = [];
  for (const key of keys)
    if (now.get(key) === known.get(key)?.digest) still.push(key);
    else known.delete(key);
  return still;
}

/**
 * 分页列表逐条读、读不出来的略过时取一页（财务账期列表、单据页、采购单列表、经营概况的最近流水）：read 按已知读不出来的（skipped() 给的，
 * 已经跳过、内容没变的）在 SQL 里排除，总数也不算它们，数、取、组装这一页。组装时又碰上新读不出来的（skipped() 多出来了），
 * 按新的名单整页重查，每次至少多排除一条，到这一页都读得出来为止：总数扣掉、这一页不少。skipped 只给 SQL 排除得了的种类。
 */
export function readablePage<K, P>(skipped: () => K[], read: (skipped: K[]) => P): P {
  for (let known = skipped(); ; ) {
    const page = read(known),
      now = skipped();
    if (now.every((key) => known.includes(key))) return page;
    known = now;
  }
}

/** 跳过以后还没记进出错记录的，记进 log（谁先到谁记，每条只记一次）；by 是这次谁在做什么 */
export function recordSkips(db: DatabaseSync, log: Pick<ProblemLog, 'record'>, by: { account: string | null; operation: string }) {
  for (const s of skippedOf(db).values()) {
    if (s.reported) continue;
    s.reported = true;
    log.record({
      source: 'server',
      account: by.account,
      operation: by.operation,
      category: '出错',
      status: s.error.status,
      message: s.problem,
      reason: errorReason(s.error),
    });
  }
}
