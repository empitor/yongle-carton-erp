import type { VersionedSqliteSpec } from '../../backup/versioned-sqlite-spec.js';

/**
 * 最近出错（logs/problems.sqlite）：服务端的出错、被拒的请求，和页面上报的失败请求、报错、出错提示。
 * 单独一个小库，不进业务库；留 30 天，总共最多 5000 条，分三份各算各的上限（见 pools），互相挤不掉；
 * 每记一条顺手清掉过期的和这一份超出的。请求体一律不存。
 * 基线是 0.9.0 的第 1 版；以后改结构在 steps 加一步（规矩见 modules/core/server/backup/versioned-sqlite-spec.ts 开头）。
 */
export const problemLogDatabase: VersionedSqliteSpec = {
  label: '出错记录库',
  baseline: 1,
  steps: [],
  create(db) {
    db.exec(`-- 库文件旁边的 run.log 是运行日志（超 2 MB 换一份，留两份），不是数据库

      -- 服务端失败的请求和页面上报，存前打码、截断；留 30 天，按来源分份限条数
      CREATE TABLE recent_problems(
        id INTEGER PRIMARY KEY,
        at TEXT NOT NULL,
        source TEXT NOT NULL CHECK(source IN ('server','page')),
        account TEXT,
        method TEXT NOT NULL DEFAULT '',
        path TEXT NOT NULL DEFAULT '',
        operation TEXT NOT NULL,
        category TEXT NOT NULL,
        status INTEGER NOT NULL,
        message TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        stack TEXT NOT NULL DEFAULT '',
        page TEXT NOT NULL DEFAULT '');
      CREATE INDEX recent_problems_at ON recent_problems(at);`);
  },
};

