import type { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { defaultDbPath, registerVersionedSqlite } from '../../core/server/index.js';

export const defaultAssistantToolsPath = () =>
  join(dirname(defaultDbPath), 'ai-tools', 'tools.sqlite');
/** 第 3 版删掉旧的长期记忆表（记忆搬进了业务库，见 modules/assistant/server/memory-move.ts） */
export const TOOL_SETTINGS_MEMORY_DROPPED = 3;
/**
 * 助手工具设置库（ai-tools/tools.sqlite）：工具和插件的启停，第 2 版起还放按账号的助手设置（account-settings.ts），
 * 不进业务库，业务数据初始化不会清掉它们。长期记忆第 2 版也在这里，第 3 版起在业务库（modules/assistant/schema/tables.ts）：
 * 打开这个库之前先把第 2 版里的记忆搬过去（modules/assistant/server/memory-move.ts），再由第 3 步删旧表；升级前备份（snapshots/）里留着搬之前的记忆。
 * 基线是 0.9.0 的第 2 版：0.8.4 留下的（没记版本）打开时删掉重建；以后改结构在 steps 加一步，设置留着
 * （规矩见 modules/core/server/backup/versioned-sqlite-spec.ts 开头）。
 */
export const toolSettingsDatabase = {
  label: '助手工具设置库',
  baseline: 2,
  steps: [
    {
      version: TOOL_SETTINGS_MEMORY_DROPPED,
      name: '长期记忆搬进业务库，删掉旧表',
      up: (db: DatabaseSync) => db.exec('DROP TABLE assistant_memories'),
    },
  ],
  configure(db: DatabaseSync) {
    db.exec('PRAGMA synchronous=FULL');
  },
  create(db: DatabaseSync) {
    db.exec(`-- 单个工具和整组工具的启停
      CREATE TABLE tool_settings(name TEXT PRIMARY KEY, enabled INTEGER NOT NULL, updated_at TEXT NOT NULL);
      -- tool_settings 的修订号，每次保存启停加一
      CREATE TABLE tool_settings_revision(id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL);`);
    // 按账号的助手设置（account-settings.ts），每行都带 user_id
    db.exec(`-- 按账号的设置（自动记忆 memory.autoSave、思考档位 assistant.thinking）
      CREATE TABLE assistant_account_settings(
        user_id TEXT NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(user_id, name)
      ) STRICT;`);
  },
};
// 默认位置登记进配置库登记表：恢复备份的维护命令行不打开这个库，靠这一条认出备份里的 ai-tools/tools.sqlite、支持到第几版
registerVersionedSqlite('助手', toolSettingsDatabase, defaultAssistantToolsPath);
