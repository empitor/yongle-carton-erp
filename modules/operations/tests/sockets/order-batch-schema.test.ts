// 插座 orderBatchSchema：业务库升级第 27 步，采购库存把订货单表里的导出关联交给单据导出回填，再删掉那一列。
// 重写采购库存时靠这条判断插座有没有接对。用内存库按升级前的样子建一张只含相关列的订货单表（虚构数据）。
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { orderBatchSchema } from '../../schema/index.js';

test('读出还存着导出关联的订货单（编号是大整数），删列后表里只剩编号', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE order_batches(id INTEGER PRIMARY KEY, number TEXT, export_id TEXT);
      CREATE INDEX order_batches_export ON order_batches(export_id);
      INSERT INTO order_batches VALUES(1,'虚构订货单-1','虚构导出-1'),(2,'虚构订货单-2',NULL);`);
    assert.deepEqual(orderBatchSchema.exportLinksV27(db), [{ batchId: 1n, exportId: '虚构导出-1' }]);
    orderBatchSchema.removeExportColumnV27(db);
    const columns = db.prepare("SELECT name FROM pragma_table_info('order_batches')").all().map((c) => c.name);
    assert.deepEqual(columns, ['id', 'number']);
    assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='order_batches_export'").get()?.n, 0);
  } finally {
    db.close();
  }
});
