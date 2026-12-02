// 由 scripts/schema-rows.ts 按建表生成（npm run schema:dump），不要手改；modules/core/tests/schema-evolution.test.ts 核对它和建表一致。
// 类型按声明的列类型：INTEGER、REAL 是 number，TEXT 是 string，BLOB 是 Uint8Array；NOT NULL 和主键以外的列可空。
import { z } from 'zod';

/** 基础：一张表一个行结构 */
export const rows = {
  // migration
  schema_migrations: z.object({
    version: z.number(),
    name: z.string(),
    applied_at: z.string(),
    app_version: z.string(),
  }),
  // base
  business_audit: z.object({
    id: z.number(),
    at: z.string(),
    actor_id: z.string(),
    actor_name: z.string(),
    source: z.string(),
    action: z.string(),
    entity: z.string(),
    record_id: z.number().nullable(),
    document: z.string(),
  }),
  record_lifecycle: z.object({
    entity: z.string(),
    record_id: z.number(),
    archived_at: z.string(),
    actor_id: z.string(),
  }),
  permanent_record_deletions: z.object({
    entity: z.string(),
    record_id: z.number(),
    deleted_at: z.string(),
    actor_id: z.string(),
    label: z.string(),
  }),
  operation_requests: z.object({
    kind: z.string(),
    actor_id: z.string(),
    request_id: z.string(),
    digest: z.string(),
    created_at: z.string(),
    result: z.string(),
  }),
  number_sequences: z.object({
    scope: z.string(),
    last: z.number(),
    updated_at: z.string(),
  }),
  // 出错记录库
  recent_problems: z.object({
    id: z.number(),
    at: z.string(),
    source: z.string(),
    account: z.string().nullable(),
    method: z.string(),
    path: z.string(),
    operation: z.string(),
    category: z.string(),
    status: z.number(),
    message: z.string(),
    reason: z.string(),
    stack: z.string(),
    page: z.string(),
  }),
};
