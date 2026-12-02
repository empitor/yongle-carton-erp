import type { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { defaultDbPath, registerVersionedSqlite } from '../../core/server/index.js';

/**
 * AI 识别工作区库（ai-imports/workspaces.sqlite）的结构，基线是 0.9.0 的第 3 版；表结构或工作区里存的字段变了，
 * 在 steps 加一步（规矩见 modules/core/server/backup/versioned-sqlite-spec.ts 开头），识别到一半的工作留着。
 * 工作区按编号引用客户、产品、到货单；0.9.0 的业务库从空库开始、编号重新排，
 * 以前留下的工作区会对到别的档案上：0.8.4 留下的（没记版本）比基线旧，按配置库的统一规则打开时删掉重建。
 * 同一原件可以建多个识别任务：file_hash 只建普通索引，不唯一。
 */
export const workspaceDatabase = {
  label: 'AI 识别工作区',
  baseline: 3,
  steps: [],
  configure(db: DatabaseSync) {
    db.exec('PRAGMA synchronous=FULL');
  },
  create(db: DatabaseSync) {
    db.exec(`-- 原件按工作区存在 ai-imports/<编号>/，正式导入的原件另存 import-archive/

      -- 识别结果 JSON，归档标记也在里面；没有回收站表，不存“已核对”标记
      CREATE TABLE workspaces(id TEXT PRIMARY KEY,file_hash TEXT NOT NULL,revision INTEGER NOT NULL,document TEXT NOT NULL);
      CREATE INDEX workspaces_hash ON workspaces(file_hash);
      -- 错误档案
      CREATE TABLE recognition_failures(id TEXT PRIMARY KEY,workspace_id TEXT,recorded_at TEXT NOT NULL,legacy_key TEXT UNIQUE,document TEXT NOT NULL);
      CREATE INDEX recognition_failure_workspace ON recognition_failures(workspace_id,recorded_at);`);
  },
};
/** AI 识别工作区的默认目录：业务库所在目录下的 ai-imports（server/index.ts 装配时给 ImportManager 的就是它） */
export const defaultWorkspaceDirectory = () => join(dirname(defaultDbPath), 'ai-imports');
// 默认位置登记进配置库登记表：恢复备份的维护命令行不打开工作区，
// 靠这一条认出备份里的 ai-imports/workspaces.sqlite；0.9.0 以前留下的（没记版本）在恢复之前就拒绝
registerVersionedSqlite('识别导入', workspaceDatabase, () => join(defaultWorkspaceDirectory(), 'workspaces.sqlite'));
