// 由 scripts/schema-rows.ts 按建表生成（npm run schema:dump），不要手改；modules/core/tests/schema-evolution.test.ts 核对它和建表一致。
// 类型按声明的列类型：INTEGER、REAL 是 number，TEXT 是 string，BLOB 是 Uint8Array；NOT NULL 和主键以外的列可空。
import { z } from 'zod';

/** 单据流转：一张表一个行结构 */
export const rows = {
  // flow-documents
  flow_documents: z.object({
    id: z.number(),
    kind: z.string(),
    number: z.string(),
    date: z.string(),
    status: z.string(),
    version: z.number(),
    planned_date: z.string().nullable(),
    delivered_at: z.string().nullable(),
    order_batch_id: z.number().nullable(),
    correction_of: z.number().nullable(),
    replaced_by: z.number().nullable(),
    actor_id: z.string(),
    actor_name: z.string(),
    created_at: z.string(),
    updated_at: z.string(),
    document: z.string(),
  }),
  // flow-refs
  flow_refs: z.object({
    document_id: z.number(),
    customer_id: z.number().nullable(),
    supplier_id: z.number().nullable(),
    product_id: z.number().nullable(),
    order_id: z.number().nullable(),
    order_line_id: z.number().nullable(),
    purchase_id: z.number().nullable(),
    purchase_line_id: z.number().nullable(),
    stock_id: z.number().nullable(),
    task_id: z.number().nullable(),
    site_id: z.number().nullable(),
  }),
  // flow
  flow_receipt_keys: z.object({
    supplier_id: z.number(),
    reference: z.string(),
    document_id: z.number(),
  }),
  flow_file_uses: z.object({
    hash: z.string(),
    document_id: z.number(),
  }),
  flow_sources: z.object({
    id: z.string(),
    kind: z.string(),
    file_name: z.string(),
    hash: z.string(),
    format: z.string(),
    actor_id: z.string(),
    created_at: z.string(),
    document: z.string(),
    bytes: z.instanceof(Uint8Array),
  }),
  purchase_returns: z.object({
    id: z.number(),
    number: z.string(),
    arrival_id: z.number(),
    date: z.string(),
    status: z.string(),
    version: z.number(),
    actor_id: z.string(),
    actor_name: z.string(),
    created_at: z.string(),
    updated_at: z.string(),
    document: z.string(),
  }),
  flow_task_progress: z.object({
    task_id: z.number(),
    planned_units: z.number(),
    completed_units: z.number(),
  }),
};
