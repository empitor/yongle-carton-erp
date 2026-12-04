// 由 scripts/schema-rows.ts 按建表生成（npm run schema:dump），不要手改；modules/core/tests/schema-evolution.test.ts 核对它和建表一致。
// 类型按声明的列类型：INTEGER、REAL 是 number，TEXT 是 string，BLOB 是 Uint8Array；NOT NULL 和主键以外的列可空。
import { z } from 'zod';

/** 单据导出：一张表一个行结构 */
export const rows = {
  // documents
  document_exports: z.object({
    id: z.string(),
    digest: z.string(),
    record_kind: z.string(),
    record_id: z.number(),
    actor_id: z.string(),
    format: z.string(),
    filename: z.string(),
    sha256: z.string(),
    size: z.number(),
    template_id: z.string(),
    template_revision: z.number(),
    batch_number: z.string().nullable(),
    ship_date: z.string().nullable(),
    created_at: z.string(),
    delivered_at: z.string().nullable(),
    completed_at: z.string().nullable(),
    options: z.string(),
    template_snapshot: z.string(),
    bytes: z.instanceof(Uint8Array).nullable(),
  }),
  document_template_settings: z.object({
    id: z.number(),
    revision: z.number(),
    updated_at: z.string(),
    actor_id: z.string(),
    actor_name: z.string(),
    document: z.string(),
  }),
  document_export_order_batches: z.object({
    batch_id: z.number(),
    export_id: z.string(),
  }),
};
