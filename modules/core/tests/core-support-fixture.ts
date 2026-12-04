// 基础模块主人夹具：向共享测试夹具暴露内部登录缓存清理、业务库打开入口，以及 schema_migrations / sqlite_sequence 的测试读写。
import type { DatabaseSync } from 'node:sqlite';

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
