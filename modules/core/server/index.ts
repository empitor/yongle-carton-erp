export { reviewedAssistantGrant, validAssistantGrant } from './http/assistant-approval.js';
export type { Actor } from './http/actor.js';
export type { RequestAuth } from './http/request-auth.js';
export { splitPassword } from './http/request-auth.js';
export { audit, deletedRecords, viaEntry } from './records/audit.js';
export { changeArchive, recordArchiveTarget } from './records/archive.js';
export type { ArchiveTarget } from './records/archive.js';
export { FILE_NAME_MAX, validateAttachment } from './files/attachment-validation.js';
export { validateOffice } from './files/office-validation.js';
export { createFullBackup, restoreFullBackup } from './backup/backup.js';
export { readBackupManifest } from './backup/backup-manifest.js';
export { autoBackupFailure, scheduleDailyBackup } from './backup/backup-auto.js';
export { validateBusinessDatabase } from './backup/backup-check.js';
export { snapshotBeforeDestructive } from './backup/snapshots.js';
export { backupDirectory, configDirectory } from './backup/config-paths.js';
// 凭据加密（AI 密钥、机器人 Secret）：启动前核对平台和主密钥权限，存配置库前加密
export { credentialProtection } from './backup/credential-store.js';
export type { SecretProtector } from './backup/credential-store.js';
export { Store, archivedAmongEach, archivedIdsIn, defaultDbPath } from './storage/db.js';
export { clientNetwork, forwardedClient, hasProxyHeaders, proxyIngress, readDeployment } from './http/deployment.js';
export type { Deployment } from './http/deployment.js';
export { isLocalAdministrator, localAdministratorActor, requireLocalAdministrator } from './http/local-administrator.js';
export { AppError, ConflictError, InputError, StoredDataError, constraintFailure, failureMessage, isConstraintError } from './http/errors.js';
export { SchemaError, currentSchemaVersion, stamp } from '../schema/index.js';
export { acquireLock } from './storage/lock.js';
export { clampPage, pageRows, parsePaging } from './http/paging.js';
export {
  canEnterSuperMode,
  financeOnlyApiAllowed,
  includeArchivedFor,
  includeArchivedForRecord,
  isSuperMode,
  requirePermission,
  requireSignedIn,
  requireSuperAdminAccount,
  requireSuperModeFor,
  superModeDenied,
} from './http/permissions.js';
// 基础模块自己的表的删除、初始化规则（加载基础模块时登记）
import './records/deletion-base.js';
import './records/rehearsal-observation.js';
export { beforeRecordDeleted, deletionLabel, deletionMirror, deletionOps, deletionPlanners, registerRecordDeletion, registerReset, registerTableDeletion, requireDeletionTables, requireRecordDeletionHook, resetClear, resetCounts, resetParticipants, textOf } from './records/deletion-rules.js';
// 归档标记、墓碑能记的记录种类：各模块登记自己的（modules/core/server/records/kinds/record-kinds.ts）
export { registerRecordKinds } from './records/kinds/record-kinds.js';
export type { DeletionContext, DeletionGraph, DeletionRow } from './records/deletion-rules.js';
export { onceByRequest, operationRequest, purgeOperationRequests, replayRequest, requestDone, saveRequest, updateRequestResult } from './storage/requests.js';
export { inSavepoint, rehearse } from './storage/savepoint.js';
export { assertPreviewCurrent, previewDigest } from './storage/preview-digest.js';
export { peekSequence, takeSequence } from './storage/sequences.js';
export { scheduleDailyCleanup } from './backup/cleanup.js';
export { openEventStream, pipeBytes, watchDisconnect } from './http/stream.js';
export { openVersionedSqlite, precheckVersionedSqlite } from './backup/versioned-sqlite.js';
export { VersionedSqliteError, registerVersionedSqlite } from './backup/versioned-sqlite-spec.js';
export type { VersionedSqliteSpec } from './backup/versioned-sqlite-spec.js';
// 补丁回滚、换回旧程序以后把配置库换回升级前的备份（维护命令行 revert-config-upgrades 用）
export { revertConfigUpgrades } from './backup/versioned-sqlite-backup.js';
export { nextAutoId } from './storage/ids.js';
export * as registries from './registries.js';
// 工具写法（tool-kit/）：各模块交给助手的工具怎么定义、方案和上下文的形状、共用的参数小件
export * as toolKit from './tool-kit/index.js';
// 出错记录（modules/core/server/diagnostics/）：请求关卡记失败的请求、页面上报，最近出错的读取。
// 系统资料和账号也用这里的读取权限、分页、遮密钥等公共规则。
export { ProblemLog, readRecentProblems } from './diagnostics/problem-log.js';
export { problemCategories } from './diagnostics/problem-kinds.js';
export { recordFailedRequests } from './diagnostics/request-recorder.js';
export { pageProblemRouter } from './diagnostics/page-problems.js';
export { defaultProblemLogPath, programRoot } from './diagnostics/paths.js';
export { isoTime, pageWindow } from './diagnostics/reading.js';
export { safeCodeText, safeText } from './diagnostics/redact.js';
// 各模块从自己的 schema/rows.ts 取行结构，在读库时用 one、many、exists、count 校验（sql.ts）
export { count, exists, many, one } from './storage/sqlite/sql.js';
// 库里读出来的数据（行、JSON 列）不合结构：抛 StoredDataError（回 500、记日志），单据内容等 JSON 列用 parseStoredJson 读
export { parseStoredJson } from './storage/sqlite/sql.js';
// 库里存的记录（diagnostics/stored-data.ts）：写之前核对存进去和读回来一模一样（exactlyStorable：onceByRequest 的结果、财务期末明细），
// 读不出来的跳过那一条、待记出错记录（readOrSkip 总是跳过；readListed 只在 skipUnreadable 包住的列表、汇总里跳过；recordSkips 记出错记录）
export * as storedData from './diagnostics/stored-data.js';
// 生成行结构用（scripts/schema-rows.ts）：登记过的配置库规格
export { registeredVersionedSqlite } from './backup/versioned-sqlite-spec.js';
export { schemaTools } from '../schema/tools.js';
export { done, notFound, refuse, route } from './http/route.js';
export type { RouteReply } from './http/route.js';
export { Throttle } from './http/throttle.js';
// 只有服务端用的录入口径（查重比名字的两档键、单位不对时的提示），合成一个出口
export * as inputRules from './http/input-rules.js';
// 页面地址带查询参数：只有助手打开页面用
export { withPageQuery } from './http/page-links.js';
