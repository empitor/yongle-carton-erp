import type { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { configDirectory, registerVersionedSqlite } from '../../core/server/index.js';

/** 和 AI 密钥一样放在业务库之外（配置目录下的 bots/bots.sqlite），Secret 只存加密后的内容。 */
export function defaultBotSettingsPath() {
  return join(configDirectory(), 'bots', 'bots.sqlite');
}

/**
 * 机器人设置库：每家一行。基线是 0.9.0 的第 1 版，以后改结构在 steps 加一步（规矩见 modules/core/server/backup/versioned-sqlite-spec.ts 开头）；
 * 第 1 版的 CHECK 保留发布时的渠道；再加一家要加一步重建 bots 表（CHECK 不能单独改）。
 */
export const botDatabase = {
  label: '机器人设置库',
  baseline: 1,
  steps: [],
  create(db: DatabaseSync) {
    db.exec(
      `-- 每家一行：应用编号、加密的 Secret、是否启用
      CREATE TABLE bots(channel TEXT PRIMARY KEY CHECK(channel IN ('wecom_bot','feishu_bot','dingtalk_bot')),app_id TEXT NOT NULL,secret TEXT NOT NULL,enabled INTEGER NOT NULL,updated_at TEXT NOT NULL)`,
    );
  },
};
// 默认位置登记进配置库登记表：恢复备份时据此认出备份 _extra 里的那一份是机器人设置库、支持到第几版
registerVersionedSqlite('收件箱', botDatabase, defaultBotSettingsPath);
