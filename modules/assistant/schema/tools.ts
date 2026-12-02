import type { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { defaultDbPath, registerVersionedSqlite } from '../../core/server/index.js';

export const defaultAssistantToolsPath = () =>
  join(dirname(defaultDbPath), 'ai-tools', 'tools.sqlite');
/**
 * 助手工具设置库（ai-tools/tools.sqlite）：工具和插件的启停；第 2 版起还放按账号的助手设置（account-settings.ts）
 * 和长期记忆（memory-store.ts），不进业务库，业务数据初始化不会清掉它们。基线是 0.9.0 的第 2 版：0.8.4 留下的（没记版本）
 * 打开时删掉重建；以后改结构在 steps 加一步，长期记忆和设置留着（规矩见 modules/core/server/backup/versioned-sqlite-spec.ts 开头）。
 */
export const toolSettingsDatabase = {
  label: '助手工具设置库',
  baseline: 2,
  steps: [],
  configure(db: DatabaseSync) {
    db.exec('PRAGMA synchronous=FULL');
  },
  create(db: DatabaseSync) {
    db.exec(`-- 单个工具和整组工具的启停
      CREATE TABLE tool_settings(name TEXT PRIMARY KEY, enabled INTEGER NOT NULL, updated_at TEXT NOT NULL);
      -- tool_settings 的修订号，每次保存启停加一
      CREATE TABLE tool_settings_revision(id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL);`);
    // 按账号的助手设置（account-settings.ts）和长期记忆（memory-store.ts），每行都带 user_id
    db.exec(`-- 按账号的设置（自动记忆 memory.autoSave、思考档位 assistant.thinking）
      CREATE TABLE assistant_account_settings(
        user_id TEXT NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(user_id, name)
      ) STRICT;
      -- 长期记忆，只给本人看和改；记用到的次数和时间，上下文按它挑；上限在 modules/assistant/server/memory-rules.ts
      CREATE TABLE assistant_memories(
        id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, content TEXT NOT NULL,
        source TEXT NOT NULL CHECK(source IN ('assistant','manual')),
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, used_at TEXT, use_count INTEGER NOT NULL DEFAULT 0
      ) STRICT;
      CREATE INDEX assistant_memories_user ON assistant_memories(user_id, updated_at);`);
  },
};
// 默认位置登记进配置库登记表：恢复备份的维护命令行不打开这个库，靠这一条认出备份里的 ai-tools/tools.sqlite、支持到第几版
registerVersionedSqlite('助手', toolSettingsDatabase, defaultAssistantToolsPath);
