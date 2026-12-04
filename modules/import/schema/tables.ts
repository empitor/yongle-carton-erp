/**
 * 识别导入：订单导入的执行记录。
 * 这里只有当前完整结构的建表、建索引语句，没有业务代码。改结构的规矩见 modules/core/schema/steps.ts。
 */
import { registries } from '../../core/server/index.js';
import { salesSchemaReferences } from '../../sales/schema/index.js';

const importExecutionsSql = `
-- 订单导入的执行记录（来源和幂等）；seq 是登记先后，同一原件按它找最近一次。不存预览；
-- 同一工作区、同一人、同一摘要再交返回原回执；同一原件只能有一条挂着订单；
-- order_id 删订单时置空（全库唯一的跨模块级联）
CREATE TABLE import_executions(
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  source_id TEXT NOT NULL UNIQUE,
  file_hash TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  order_id INTEGER REFERENCES ${salesSchemaReferences.order} ON DELETE SET NULL,
  actor_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  document TEXT NOT NULL CHECK(json_valid(document))
) STRICT;
CREATE INDEX import_fingerprint_lookup ON import_executions(fingerprint);
CREATE INDEX import_hash_lookup ON import_executions(file_hash);
CREATE UNIQUE INDEX import_live_file_unique ON import_executions(file_hash) WHERE order_id IS NOT NULL;
CREATE INDEX import_order_lookup ON import_executions(order_id);

`;

registries.schemaDefinitions.register('识别导入', {
  group: 'import',
  tables: {
    import_executions: { sql: importExecutionsSql, create: (db) => db.exec(importExecutionsSql) },
  },
});
