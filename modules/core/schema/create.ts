import type { DatabaseSync } from 'node:sqlite';
import './base.js';
import { applyCreationPragmas } from './pragmas.js';
import { schemaDefinitions } from './registry.js';
import { upgradeSteps, type UpgradeStep } from './steps.js';
import { SCHEMA_BASELINE, SCHEMA_BASELINE_NAME } from './version.js';

/** 一套建表：在建库的事务里建全部表、写预置数据（版本记录由 createSchema 写） */
export type SchemaBuild = (db: DatabaseSync) => void;
/** 当前程序的建表：按数据库装配的先后建全部表，再写各组的预置数据 */
export const buildTables: SchemaBuild = (db) => {
  const groups = schemaDefinitions.groups();
  for (const group of groups) {
    for (const table of Object.values(group.tables)) table.create(db);
  }
  for (const group of groups) group.seeds?.insert(db);
};

/**
 * 空库按“当前完整结构”一次建好：先设建库的设置（事务外），再在一个事务里建全部表、写预置数据和版本记录。
 * 版本记录写第 20 版到当前版本各一行（登记的是当前结构，新库不用再跑升级步骤）。
 * 中途失败整体回滚，库里不会留下建了一半的表。
 * build、steps 默认是当前程序的建表和升级步骤；测试换一套时两者要配套（走完步骤和直接建出来是同一个结构）。
 */
export function createSchema(
  db: DatabaseSync,
  options: { appVersion: string; steps?: readonly UpgradeStep[]; build?: SchemaBuild },
) {
  applyCreationPragmas(db);
  db.exec('BEGIN IMMEDIATE');
  try {
    (options.build ?? buildTables)(db);
    const record = db.prepare('INSERT INTO schema_migrations(version,name,applied_at,app_version) VALUES(?,?,?,?)');
    const at = new Date().toISOString();
    record.run(SCHEMA_BASELINE, SCHEMA_BASELINE_NAME, at, options.appVersion);
    for (const step of options.steps ?? upgradeSteps) record.run(step.version, step.name, at, options.appVersion);
    db.exec('COMMIT');
  } catch (error) {
    // 磁盘满、读写出错这类错误 SQLite 已经自己退回了事务，再 ROLLBACK 会报“no transaction is active”把真正的原因盖掉
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}
