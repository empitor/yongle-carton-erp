// patch-rollback.mjs 里测试用到的那部分的类型（modules/core/tests/patch-rollback.test.ts）。
import type { SchemaState } from './patch-logic.mjs';

/** 回滚时要的那些：补丁开始时间、补丁前的结构版本和完整备份、服务器上的位置 */
export type RollbackContext = {
  startedAt: string;
  schemaBefore: SchemaState | null;
  backupDir: string | null;
  backupRoot: string;
  port: string;
};
/** 回滚时读写服务器的那些动作（测试里换成假的） */
export type RollbackIo = {
  readErpSh: () => string;
  roots: (string | null)[];
  revert: () => number | null;
  readVersion: (file: string) => number | null;
  readSchema: () => SchemaState | null;
  restoreDatabase: (reason: string) => boolean;
  warn: (...lines: string[]) => void;
};
/** 一份配置库升级前备份：备份文件、对应的库、从第几版升到第几版、备份时间 */
export type ConfigBackup = { backup: string; database: string; from: number; to: number; at: string };

export function hasRevertCommand(erpShText: string): boolean;
export function configUpgradeBackups(roots: (string | null)[], since: Date): ConfigBackup[];
export const versionProbe: string;
export function parseVersion(stdout: string): number | null;
export function rollbackData(ctx: RollbackContext, io: RollbackIo): boolean;
