// 由 scripts/schema-rows.ts 按建表生成（npm run schema:dump），不要手改；modules/core/tests/schema-evolution.test.ts 核对它和建表一致。
// 类型按声明的列类型：INTEGER、REAL 是 number，TEXT 是 string，BLOB 是 Uint8Array；NOT NULL 和主键以外的列可空。
import { z } from 'zod';

/** 识别导入：一张表一个行结构 */
export const rows = {
  // import
  import_executions: z.object({
    seq: z.number(),
    id: z.string(),
    source_id: z.string(),
    file_hash: z.string(),
    fingerprint: z.string(),
    order_id: z.number().nullable(),
    actor_id: z.string(),
    created_at: z.string(),
    document: z.string(),
  }),
  // AI 识别工作区
  workspaces: z.object({
    id: z.string(),
    file_hash: z.string(),
    revision: z.number(),
    document: z.string(),
  }),
  recognition_failures: z.object({
    id: z.string(),
    workspace_id: z.string().nullable(),
    recorded_at: z.string(),
    legacy_key: z.string().nullable(),
    document: z.string(),
  }),
};
