// 插座 operationsSchemaReferences：别的模块建外键时写的采购库存主键。重写采购库存时靠这条判断插座有没有接对。
// 每个写法都要真能在业务库里当外键用（表和主键列都在）。只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { operationsSchemaReferences } from '../../schema/index.js';
import { flowFixture } from '../../../../tests/support/flow-fixture.js';

test('五个主键写法都指向业务库里真有的表和主键列', () => {
  const f = flowFixture();
  try {
    const refs = {
      supplier: operationsSchemaReferences.supplier,
      purchase: operationsSchemaReferences.purchase,
      purchaseLine: operationsSchemaReferences.purchaseLine,
      stock: operationsSchemaReferences.stock,
      batch: operationsSchemaReferences.batch,
    };
    assert.deepEqual(refs, {
      supplier: 'suppliers(id)',
      purchase: 'purchases(id)',
      purchaseLine: 'purchase_lines(id)',
      stock: 'stock_items(id)',
      batch: 'order_batches(id)',
    });
    for (const ref of Object.values(refs)) {
      const [, table, column] = /^(\w+)\((\w+)\)$/.exec(ref) ?? assert.fail(ref);
      const columns = f.store.db.prepare(`SELECT name,pk FROM pragma_table_info('${table}')`).all();
      assert.ok(columns.some((c) => c.name === column && c.pk === 1), ref);
    }
  } finally {
    f.store.close();
  }
});
