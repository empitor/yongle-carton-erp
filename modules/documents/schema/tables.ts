/**
 * 单据导出：导出记录（文件内容和交付状态）、单据模板设置、订货批次的来源导出关联。
 * 这里是当前完整结构的建表、建索引语句和第 27 步升级（建关联表、从订货批次回填），没有业务代码。
 * 改结构的规矩见 modules/core/schema/steps.ts。
 */
import { count, registries, schemaTools } from '../../core/server/index.js';
import { operationsSchemaReferences, orderBatchSchema } from '../../operations/schema/index.js';

const { isDateOrNull } = schemaTools;
const V27 = 27;

const documentExportsSql = `
-- 单据导出记录：一次导出一行，文件内容和交付状态都在这里。
-- record_id 按 record_kind 指采购单或送货单，故意不加外键：单据删了，导出记录照旧留着。
-- bytes 过了保存期（文件留 180 天）清成 NULL，行、摘要、模板快照都留着。batch_number 唯一。
CREATE TABLE document_exports(
  id TEXT PRIMARY KEY,
  digest TEXT NOT NULL,
  record_kind TEXT NOT NULL CHECK(record_kind IN ('purchase','delivery')),
  record_id INTEGER NOT NULL,
  actor_id TEXT NOT NULL,
  format TEXT NOT NULL CHECK(format IN ('docx','xlsx')),
  filename TEXT NOT NULL,
  sha256 TEXT NOT NULL CHECK(length(sha256)=64),
  size INTEGER NOT NULL CHECK(size>=0),
  template_id TEXT NOT NULL,
  template_revision INTEGER NOT NULL,
  batch_number TEXT,
  ship_date TEXT CHECK(${isDateOrNull('ship_date')}),
  created_at TEXT NOT NULL,
  delivered_at TEXT,
  completed_at TEXT,
  options TEXT NOT NULL CHECK(json_valid(options)),
  template_snapshot TEXT NOT NULL CHECK(json_valid(template_snapshot)),
  bytes BLOB,
  CHECK(completed_at IS NULL OR delivered_at IS NOT NULL),
  CHECK(bytes IS NULL OR length(bytes)=size)
) STRICT;
CREATE INDEX document_exports_record ON document_exports(record_kind,record_id);
CREATE UNIQUE INDEX document_exports_batch_number ON document_exports(batch_number) WHERE batch_number IS NOT NULL;
CREATE INDEX document_exports_created ON document_exports(created_at);

`;

const documentTemplateSettingsSql = `
-- 单据模板设置：只有一行；没有这一行就是出厂默认。初始化不清
CREATE TABLE document_template_settings(
  id INTEGER PRIMARY KEY CHECK(id=1),
  revision INTEGER NOT NULL CHECK(revision>=1),
  updated_at TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  document TEXT NOT NULL CHECK(json_valid(document))
) STRICT;
`;

const orderBatchExportsV27Sql = `
-- 订货批次的来源导出：只记创建批次的那份文件，重新导出不会改写来源。
CREATE TABLE document_export_order_batches(
  batch_id INTEGER NOT NULL PRIMARY KEY REFERENCES ${operationsSchemaReferences.batch},
  export_id TEXT NOT NULL REFERENCES document_exports(id)
) STRICT;
CREATE INDEX document_export_order_batches_export ON document_export_order_batches(export_id);
`;

registries.schemaDefinitions.register('单据导出', {
  group: 'documents',
  tables: {
    document_exports: { sql: documentExportsSql, create: (db) => db.exec(documentExportsSql) },
    document_template_settings: { sql: documentTemplateSettingsSql, create: (db) => db.exec(documentTemplateSettingsSql) },
    document_export_order_batches: { sql: orderBatchExportsV27Sql, create: (db) => db.exec(orderBatchExportsV27Sql) },
  },
  steps: [{
    version: V27,
    name: '订货批次的来源导出移到单据导出的关联表',
    up(db) {
      db.exec(orderBatchExportsV27Sql);
      const insert = db.prepare('INSERT INTO document_export_order_batches(batch_id,export_id) VALUES(?,?)');
      let copied = 0;
      for (const { batchId, exportId } of orderBatchSchema.exportLinksV27(db)) {
        insert.run(batchId, exportId);
        copied++;
      }
      if (count(db, 'SELECT count(*) AS n FROM document_export_order_batches') !== copied)
        throw new Error('订货批次的来源导出关联回填不一致。');
      orderBatchSchema.removeExportColumnV27(db);
    },
  }],
});
