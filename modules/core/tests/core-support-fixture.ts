// 基础模块主人夹具：向共享测试夹具暴露内部登录缓存清理、业务库打开入口，以及 schema_migrations / sqlite_sequence 的测试读写；
// 别的模块的测试核对业务审计、归档标记、请求号、流水号时也经这里（封装 business_audit / record_lifecycle / operation_requests / number_sequences 的直接 SQL）。
import type { DatabaseSync } from 'node:sqlite';
import { count, many, type Actor, type Store } from '../server/index.js';
import { rows } from '../schema/rows.js';

export { forgetAuthState } from '../web/auth-state.js';
export { SNAPSHOT_DIRECTORY, openBusinessDatabase, type UpgradeStep } from '../schema/index.js';

/** 业务库里记录过的升级版本号列表（升序） */
export const versions = (db: DatabaseSync) =>
  db.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map((row) => Number(row.version));

/** sqlite_sequence 里每张表用过的最大编号 */
export const counters = (db: DatabaseSync) =>
  new Map(
    db
      .prepare('SELECT name, MAX(seq) AS seq FROM sqlite_sequence GROUP BY name')
      .all()
      .map((row) => [String(row.name), Number(row.seq)] as const),
  );

/** 造 0.9.0 以前旧库的 schema_migrations 两列表，并写入第 1～upTo 版 */
export function seedLegacyMigrations(db: DatabaseSync, upTo: number) {
  db.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);');
  const record = db.prepare("INSERT INTO schema_migrations(version,applied_at) VALUES(?,datetime('now'))");
  for (let version = 1; version <= upTo; version++) record.run(version);
}

/** 业务审计按哪几项筛：都不给是全部；afterId 只要编号比它大的（先用 lastAuditId 记下位置） */
export type AuditFilter = {
  entity?: string;
  action?: string;
  recordId?: number;
  source?: string;
  actorId?: string;
  afterId?: number;
};

/** 业务审计（business_audit）里符合条件的行，全部列、按编号升序；条数用 .length，明细 document 是 JSON 文字 */
export function auditRows(store: Store, filter: AuditFilter = {}) {
  const where: string[] = [],
    args: (string | number)[] = [];
  const add = (sql: string, value: string | number | undefined) => {
    if (value === undefined) return;
    where.push(sql);
    args.push(value);
  };
  add('entity=?', filter.entity);
  add('action=?', filter.action);
  add('record_id=?', filter.recordId);
  add('source=?', filter.source);
  add('actor_id=?', filter.actorId);
  add('id>?', filter.afterId);
  const sql = 'SELECT * FROM business_audit' + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY id';
  return many(store.db, rows.business_audit, sql, ...args);
}

/** 业务审计现在最大的编号（没有是 0）：之后 auditRows(store, { afterId }) 只看这以后记的 */
export const lastAuditId = (store: Store) => count(store.db, 'SELECT coalesce(max(id),0) FROM business_audit');

/** 记一条指定时间的业务审计（生产入口 audit() 只按现在记；来源照 who.source） */
export function auditAt(store: Store, who: Actor, at: string, entry: { action: string; entity: string; recordId: number | null; document: unknown }) {
  store.db
    .prepare('INSERT INTO business_audit(at,actor_id,actor_name,source,action,entity,record_id,document) VALUES(?,?,?,?,?,?,?,?)')
    .run(at, who.id, who.name, who.source, entry.action, entry.entity, entry.recordId, JSON.stringify(entry.document));
}

/** 清空业务审计（只在测试里这样做：验证别的判断不靠审计） */
export function clearAudits(store: Store) {
  store.db.exec('DELETE FROM business_audit');
}

/**
 * 直接给一条记录打归档标记（record_lifecycle）：给“以前留下的、现在归档前会拦的”状态用；
 * 正常归档走各模块的归档入口。entity 是记录种类（customers、flow_delivery……）。
 */
export function markArchived(store: Store, entity: string, id: number, who: Pick<Actor, 'id'>, at = new Date().toISOString()) {
  store.db.prepare('INSERT INTO record_lifecycle(entity,record_id,archived_at,actor_id) VALUES(?,?,?,?)').run(entity, id, at, who.id);
}

/** 全部归档标记（按写入顺序）：核对“没动归档标记” */
export const archiveMarks = (store: Store) =>
  many(store.db, rows.record_lifecycle, 'SELECT * FROM record_lifecycle ORDER BY rowid');

/** 请求号记录（operation_requests）里符合条件的行（按写入顺序）；条数用 .length */
export function requestRows(store: Store, filter: { kind?: string; requestId?: string } = {}) {
  return many(store.db, rows.operation_requests, 'SELECT * FROM operation_requests ORDER BY rowid').filter(
    (r) => (filter.kind === undefined || r.kind === filter.kind) && (filter.requestId === undefined || r.request_id === filter.requestId),
  );
}

/** 按天的流水号计数（number_sequences），按范围排序 */
export const sequenceRows = (store: Store) =>
  many(store.db, rows.number_sequences, 'SELECT * FROM number_sequences ORDER BY scope');

/** 整库快照（业务库每张表的全部行，按表名排）：前后各拍一次比相等，核对“失败后整批回滚、哪张表都没动” */
export function databaseSnapshot(store: Store) {
  const tables = store.db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((row) => String(row.name));
  return Object.fromEntries(tables.map((t) => [t, store.db.prepare('SELECT * FROM "' + t + '"').all()]));
}

/** 出错记录库（ProblemLog 的 recent_problems）全部列，按编号；给 tests/core/ 数各类记录还剩几条（.filter(...).length） */
export const problemRows = (log: { db: DatabaseSync }) =>
  many(log.db, rows.recent_problems, 'SELECT * FROM recent_problems ORDER BY id');

/**
 * 直接留一块永久删除的墓碑（permanent_record_deletions）：给只装了自己模块的测试造“那条记录已永久删除”，
 * 不核对记录种类有没有登记（记录主人模块可能没加载）；正常删除走删除规则（deletedRecords.remember）。
 */
export function markDeleted(store: Store, t: { entity: string; id: number; actorId: string; label: string; at: string }) {
  store.db
    .prepare('INSERT INTO permanent_record_deletions(entity,record_id,deleted_at,actor_id,label) VALUES(?,?,?,?,?)')
    .run(t.entity, t.id, t.at, t.actorId, t.label);
}

/** 虚构故障：写业务审计时库直接报“虚构：写审计失败”（测审计写不进时操作结果待核对）；交回撤掉故障的函数 */
export function failAuditInsert(store: Store) {
  store.db.exec("CREATE TRIGGER fail_audit_insert BEFORE INSERT ON business_audit BEGIN SELECT RAISE(ABORT,'虚构：写审计失败'); END");
  return () => store.db.exec('DROP TRIGGER fail_audit_insert');
}

/** 虚构故障：只在记“核对”那条业务审计（action 是 confirm）时库报“虚构记历史失败”，别的审计照写（测核对写完单据后出错整单回滚）；交回撤掉故障的函数 */
export function failConfirmAudit(store: Store) {
  store.db.exec("CREATE TRIGGER fail_confirm_audit BEFORE INSERT ON business_audit WHEN NEW.action='confirm' BEGIN SELECT RAISE(ABORT,'虚构记历史失败'); END");
  return () => store.db.exec('DROP TRIGGER fail_confirm_audit');
}

/** 把一种记录的归档编号整份读进来的那句（core 的 archivedIdsIn；给监听 db.prepare 的测试数读了几遍）；读法改了只改这里 */
export const isWholeArchivedRead = (sql: string) => sql === 'SELECT record_id FROM record_lifecycle WHERE entity=?';

/** 虚构故障：只在记“初始化”那条业务审计（action 是 business-reset）时库报“虚构：写初始化审计失败”，别的审计照写；临时触发器，关库即没。交回撤掉故障的函数 */
export function failResetAudit(store: Store) {
  store.db.exec(
    "CREATE TEMP TRIGGER fail_reset_audit BEFORE INSERT ON business_audit WHEN NEW.action='business-reset' BEGIN SELECT RAISE(ABORT,'虚构：写初始化审计失败'); END",
  );
  return () => store.db.exec('DROP TRIGGER fail_reset_audit');
}
