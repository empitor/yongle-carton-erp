// 由 scripts/schema-rows.ts 按建表生成（npm run schema:dump），不要手改；modules/core/tests/schema-evolution.test.ts 核对它和建表一致。
// 类型按声明的列类型：INTEGER、REAL 是 number，TEXT 是 string，BLOB 是 Uint8Array；NOT NULL 和主键以外的列可空。
import { z } from 'zod';

/** 收件箱：一张表一个行结构 */
export const rows = {
  // inbox
  inbox_items: z.object({
    id: z.number(),
    channel: z.string(),
    external_id: z.string(),
    sender_id: z.string(),
    sender_name: z.string(),
    conversation: z.string(),
    kind: z.string(),
    text: z.string(),
    file_name: z.string().nullable(),
    file_mime: z.string().nullable(),
    file_size: z.number().nullable(),
    file_sha256: z.string().nullable(),
    status: z.string(),
    converted_kind: z.string().nullable(),
    converted_ref: z.string().nullable(),
    handled_by: z.string().nullable(),
    handled_at: z.string().nullable(),
    version: z.number(),
    received_at: z.string(),
    created_at: z.string(),
    order_id: z.number().nullable(),
    order_number: z.string().nullable(),
  }),
  inbox_files: z.object({
    sha256: z.string(),
    size: z.number(),
    content: z.instanceof(Uint8Array),
  }),
  // 机器人设置库
  bots: z.object({
    channel: z.string(),
    app_id: z.string(),
    secret: z.string(),
    enabled: z.number(),
    updated_at: z.string(),
  }),
};
