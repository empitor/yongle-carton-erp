// patch-logic.mjs 里测试用到的那部分的类型（modules/core/tests/patch-rollback.test.ts、tests/release/patch-and-package.test.ts、
// tests/core/local-service.test.ts）。
/** erp.env 没写 PORT 时服务监听的端口（照 server/local-service.ts 的 DEFAULT_PORT） */
export const DEFAULT_PORT: number;
/** 业务库的结构版本：库在不在、schema_migrations 里记的各版 */
export type SchemaState = { exists: boolean; versions: number[] };
/** 回滚时业务库怎么处理：只换文件、用补丁前的完整备份恢复、转人工 */
export type RollbackPlan = { action: 'files-only' | 'restore-db' | 'manual'; reason: string };
export function rollbackPlan(o: { before: SchemaState | null; after: SchemaState | null; backupDir: string | null }): RollbackPlan;
export function manualSteps(ctx: { backupDir: string | null; backupRoot: string; port: string }): string[];
export function parseBackupDir(output: string): string | null;
export function parseEnv(text: string): Record<string, string>;
export function configDirOf(env: Record<string, string>, passwdText: string): string | null;
export function patchTarget(path: string): string | null;
export const schemaProbe: string;
export function parseSchema(stdout: string): SchemaState | null;
/** 拿到补丁锁返回释放函数；另一个补丁正在跑就抛错 */
export function acquireLock(path: string, info?: Record<string, unknown>, isAlive?: (pid: number) => boolean): () => void;
