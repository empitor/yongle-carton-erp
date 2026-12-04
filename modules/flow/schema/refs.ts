import { rows } from './rows.js';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { many, one, registries } from '../../core/server/index.js';
import { salesRegistry } from '../../sales/server/index.js';
import { salesSchemaReferences } from '../../sales/schema/index.js';
import { operationsSchemaReferences } from '../../operations/schema/index.js';

const VERSION = 26;
// 厂区用独立引用行。删除厂区时可以删整行，客户及明细的引用不会被一并删掉。
const siteColumn = `site_id INTEGER REFERENCES ${salesSchemaReferences.site}
    CHECK(site_id IS NULL OR (customer_id IS NULL AND supplier_id IS NULL AND product_id IS NULL
      AND order_id IS NULL AND order_line_id IS NULL AND purchase_id IS NULL AND purchase_line_id IS NULL
      AND stock_id IS NULL AND task_id IS NULL))`;
const siteIndexes = `CREATE INDEX flow_refs_site ON flow_refs(site_id) WHERE site_id IS NOT NULL;
CREATE UNIQUE INDEX flow_refs_document_site ON flow_refs(document_id) WHERE site_id IS NOT NULL;`;

const refsTable = `
-- 单据和客户、供应商、产品、订单及明细、采购单及明细、库存品、生产任务、收货厂区的关联。
-- 写单据时同时维护；各列都是外键、有索引。完工单找生产任务走 task_id，送货单查收货厂区走 site_id。
CREATE TABLE flow_refs(
  document_id INTEGER NOT NULL REFERENCES flow_documents(id),
  customer_id INTEGER REFERENCES ${salesSchemaReferences.customer},
  supplier_id INTEGER REFERENCES ${operationsSchemaReferences.supplier},
  product_id INTEGER REFERENCES ${salesSchemaReferences.product},
  order_id INTEGER REFERENCES ${salesSchemaReferences.order},
  order_line_id INTEGER REFERENCES ${salesSchemaReferences.orderLine},
  purchase_id INTEGER REFERENCES ${operationsSchemaReferences.purchase},
  purchase_line_id INTEGER REFERENCES ${operationsSchemaReferences.purchaseLine},
  stock_id INTEGER REFERENCES ${operationsSchemaReferences.stock},
  task_id INTEGER REFERENCES flow_documents(id),
  ${siteColumn}
) STRICT;
CREATE INDEX flow_refs_document ON flow_refs(document_id);
CREATE INDEX flow_refs_order ON flow_refs(order_id);
CREATE INDEX flow_refs_order_line ON flow_refs(order_line_id);
CREATE INDEX flow_refs_purchase ON flow_refs(purchase_id);
CREATE INDEX flow_refs_task ON flow_refs(task_id);
CREATE INDEX flow_refs_purchase_line ON flow_refs(purchase_line_id);
CREATE INDEX flow_refs_stock ON flow_refs(stock_id);
CREATE INDEX flow_refs_product ON flow_refs(product_id);
CREATE INDEX flow_refs_customer ON flow_refs(customer_id);
CREATE INDEX flow_refs_supplier ON flow_refs(supplier_id);
${siteIndexes}
`;

const numberRow = rows.flow_documents.pick({ number: true });
const siteCandidate = numberRow.extend({ siteId: z.number().nullable(), customerId: z.number().nullable() });

function validateSites(db: DatabaseSync) {
  // SQLite 的 JSON 整数可能超出 JS 安全范围，在 SQL 中先判，再把编号交给销售查询。
  const max = Number.MAX_SAFE_INTEGER;
  const deliveries = many(
    db, siteCandidate,
    `SELECT number,
       CASE WHEN json_type(document,'$.siteId')='integer' AND json_extract(document,'$.siteId') BETWEEN 1 AND ?
         THEN json_extract(document,'$.siteId') END AS siteId,
       CASE WHEN json_type(document,'$.customerId')='integer' AND json_extract(document,'$.customerId') BETWEEN 1 AND ?
         THEN json_extract(document,'$.customerId') END AS customerId
     FROM flow_documents
     WHERE kind='delivery' AND json_type(document,'$.siteId')<>'null' ORDER BY id`,
    max, max,
  );
  const ids = new Set(deliveries.flatMap((delivery) => delivery.siteId === null ? [] : [delivery.siteId]));
  const owners = salesRegistry.siteOwners(db, [...ids]);
  for (const { number, siteId, customerId } of deliveries)
    if (siteId === null || customerId === null || owners.get(siteId) !== customerId)
      throw new Error('送货单厂区引用无效：' + number);
}

function verifyBackfill(db: DatabaseSync) {
  // 正向找少写或写错的引用，反向找多写的引用。部分唯一索引保证每张单至多一行。
  const mismatch = one(
    db, numberRow.extend({ number: numberRow.shape.number.nullable() }),
    `SELECT d.number
     FROM flow_documents d LEFT JOIN flow_refs r ON r.document_id=d.id AND r.site_id IS NOT NULL
     WHERE d.kind='delivery' AND r.site_id IS NOT json_extract(d.document,'$.siteId')
     UNION ALL
     SELECT d.number
     FROM flow_refs r LEFT JOIN flow_documents d ON d.id=r.document_id
     WHERE r.site_id IS NOT NULL AND (d.kind IS NOT 'delivery' OR r.site_id IS NOT json_extract(d.document,'$.siteId'))
     LIMIT 1`,
  );
  if (mismatch) throw new Error('送货单厂区引用回填不一致' + (mismatch.number === null ? '。' : '：' + mismatch.number));
}

registries.schemaDefinitions.register('单据流转', {
  group: 'flow-refs',
  tables: { flow_refs: { sql: refsTable, create: (db) => db.exec(refsTable) } },
  steps: [{
    version: VERSION,
    name: '送货单的收货厂区引用加进单据关联表',
    up(db) {
      db.exec(`ALTER TABLE flow_refs ADD COLUMN ${siteColumn};
${siteIndexes}`);
      validateSites(db);
      db.exec(`INSERT INTO flow_refs(document_id, site_id)
        SELECT id, json_extract(document, '$.siteId') FROM flow_documents
        WHERE kind='delivery' AND json_type(document, '$.siteId')='integer' ORDER BY id`);
      verifyBackfill(db);
    },
  }],
});
