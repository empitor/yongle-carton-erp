// 由 scripts/schema-rows.ts 按建表生成（npm run schema:dump），不要手改；modules/core/tests/schema-evolution.test.ts 核对它和建表一致。
// 类型按声明的列类型：INTEGER、REAL 是 number，TEXT 是 string，BLOB 是 Uint8Array；NOT NULL 和主键以外的列可空。
import { z } from 'zod';

/** 助手：一张表一个行结构 */
export const rows = {
  // assistant
  assistant_threads: z.object({
    id: z.string(),
    user_id: z.string(),
    title: z.string(),
    created_at: z.string(),
    updated_at: z.string(),
    document: z.string(),
  }),
  assistant_messages: z.object({
    seq: z.number(),
    id: z.string(),
    thread_id: z.string(),
    role: z.string(),
    created_at: z.string(),
    text: z.string(),
    document: z.string(),
  }),
  assistant_runs: z.object({
    id: z.string(),
    thread_id: z.string(),
    user_id: z.string(),
    state: z.string(),
    created_at: z.string(),
    document: z.string(),
  }),
  assistant_previews: z.object({
    id: z.string(),
    thread_id: z.string(),
    user_id: z.string(),
    session_binding: z.string(),
    expires_at: z.number(),
    digest: z.string(),
    document: z.string(),
    result: z.string().nullable(),
  }),
  assistant_audit: z.object({
    id: z.number(),
    user_id: z.string(),
    thread_id: z.string().nullable(),
    tool: z.string(),
    state: z.string(),
    created_at: z.string(),
    document: z.string(),
  }),
  assistant_attachments: z.object({
    seq: z.number(),
    id: z.string(),
    thread_id: z.string(),
    user_id: z.string(),
    upload_id: z.string(),
    name: z.string(),
    size: z.number(),
    mime: z.string(),
    kind: z.string(),
    sha256: z.string(),
    created_at: z.string(),
    deleted_at: z.string().nullable(),
    metadata: z.string(),
    bytes: z.instanceof(Uint8Array).nullable(),
  }),
  assistant_message_attachments: z.object({
    message_id: z.string(),
    attachment_id: z.string(),
  }),
  // 助手工具设置库
  tool_settings: z.object({
    name: z.string(),
    enabled: z.number(),
    updated_at: z.string(),
  }),
  tool_settings_revision: z.object({
    id: z.number(),
    revision: z.number(),
  }),
  assistant_account_settings: z.object({
    user_id: z.string(),
    name: z.string(),
    value: z.string(),
    updated_at: z.string(),
  }),
  assistant_memories: z.object({
    id: z.number(),
    user_id: z.string(),
    content: z.string(),
    source: z.string(),
    created_at: z.string(),
    updated_at: z.string(),
    used_at: z.string().nullable(),
    use_count: z.number(),
  }),
};
