import type { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { defaultDbPath, registerVersionedSqlite } from '../../core/server/index.js';

const defaultPromptSettingsDirectory = () => join(dirname(defaultDbPath), 'ai-prompts');
export const defaultPromptSettingsPath = () => join(defaultPromptSettingsDirectory(), 'presets.sqlite');
/**
 * 提示词库（ai-prompts 下每个模块一个文件）：prompt_settings 一行 JSON，用 PRAGMA user_version 记结构版本。
 * 基线是 0.9.0 的第 2 版：比它旧的（0.8.4 留下的）打开时删掉、按当前默认重建；以后改结构在 steps 加一步，改过的提示词留着；
 * 比程序新的拒绝打开（规矩见 modules/core/server/backup/versioned-sqlite-spec.ts 开头）。
 * 默认文字变了不用改版本：没改过的默认在打开时自动换新（prompt-defaults.ts）。
 */
export const promptDatabase = {
  label: '提示词库',
  baseline: 2,
  steps: [],
  configure(db: DatabaseSync) {
    db.exec('PRAGMA synchronous=FULL');
  },
  create(db: DatabaseSync) {
    db.exec(`-- 每个提示词模块一个文件（文件名由各模块登记）。
      -- 默认文字变了不用升版本，没改过的默认打开时自动换新

      -- 一行 JSON（每个文件各一张）
      CREATE TABLE prompt_settings(id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, document TEXT NOT NULL)`);
  },
};
// 每个提示词模块的默认文件都登记进配置库登记表：恢复备份的维护命令行不打开提示词库，
// 靠这一条认出备份里 ai-prompts 下的文件是提示词库、支持到第几版
export function registerPromptStore(storageFile: string) {
  registerVersionedSqlite('AI接入', promptDatabase, () => join(defaultPromptSettingsDirectory(), storageFile));
}
