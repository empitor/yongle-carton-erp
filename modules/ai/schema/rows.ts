// 由 scripts/schema-rows.ts 按建表生成（npm run schema:dump），不要手改；modules/core/tests/schema-evolution.test.ts 核对它和建表一致。
// 类型按声明的列类型：INTEGER、REAL 是 number，TEXT 是 string，BLOB 是 Uint8Array；NOT NULL 和主键以外的列可空。
import { z } from 'zod';

/** AI接入：一张表一个行结构 */
export const rows = {
  // AI 设置库
  ai_settings: z.object({
    id: z.number(),
    document: z.string(),
  }),
  // 提示词库
  prompt_settings: z.object({
    id: z.number(),
    revision: z.number(),
    document: z.string(),
  }),
};
