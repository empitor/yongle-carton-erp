import type { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { configDirectory, registerVersionedSqlite } from '../../core/server/index.js';

/** AI 设置库的默认位置：固定在用户的配置目录下，与项目目录、构建目录、启动工作目录无关 */
export function defaultAiSettingsPath() {
  return join(configDirectory(), 'ai', 'settings.sqlite');
}

/**
 * AI 设置库（配置目录下的 ai/settings.sqlite）：一行 JSON。基线是 0.9.0 的第 2 版，只放 DOCUMENT_FORMAT 格式的文档；
 * 0.8.4 记的是第 1 版（多套预设），比基线旧，打开时删掉重建。以后改结构在 steps 加一步（规矩见 modules/core/server/backup/versioned-sqlite-spec.ts 开头）。
 */
export const settingsDatabase = {
  label: 'AI 设置库',
  baseline: 2,
  steps: [],
  configure(db: DatabaseSync) {
    db.exec('PRAGMA synchronous=FULL; PRAGMA secure_delete=ON');
  },
  create(db: DatabaseSync) {
    db.exec(`-- 一行 JSON：DeepSeek 密钥和识别并发数。密钥加密存：Windows 用 DPAPI；Linux 用 AES-256-GCM，
      -- 主密钥在配置目录 credentials/master.key，不进备份
      CREATE TABLE ai_settings(id INTEGER PRIMARY KEY CHECK(id=1), document TEXT NOT NULL)`);
  },
};
// 默认位置登记进配置库登记表：恢复备份时据此认出备份 _extra 里的那一份是 AI 设置库、支持到第几版
registerVersionedSqlite('AI接入', settingsDatabase, defaultAiSettingsPath);
