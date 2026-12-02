// 由 scripts/schema-rows.ts 按建表生成（npm run schema:dump），不要手改；modules/core/tests/schema-evolution.test.ts 核对它和建表一致。
// 类型按声明的列类型：INTEGER、REAL 是 number，TEXT 是 string，BLOB 是 Uint8Array；NOT NULL 和主键以外的列可空。
import { z } from 'zod';

/** 账号：一张表一个行结构 */
export const rows = {
  // 账号库
  users: z.object({
    id: z.string(),
    name: z.string(),
    salt: z.string(),
    password_hash: z.string(),
    permissions: z.string(),
    role: z.string(),
    disabled_at: z.string().nullable(),
    must_change_password: z.number(),
    temp_password_expires: z.number().nullable(),
  }),
  auth_events: z.object({
    id: z.number(),
    at: z.string(),
    actor_id: z.string().nullable(),
    action: z.string(),
  }),
  account_requests: z.object({
    id: z.string(),
    kind: z.string(),
    name: z.string(),
    note: z.string(),
    salt: z.string().nullable(),
    password_hash: z.string().nullable(),
    client: z.string(),
    created_at: z.number(),
  }),
  auth_sessions: z.object({
    token_hash: z.string(),
    user_id: z.string(),
    expires: z.number(),
  }),
};
