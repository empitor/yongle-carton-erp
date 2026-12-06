// 插座 salesSchemaReferences：别的模块建表时外键引用客户产品订单的哪张表的哪一列。
// 重写客户产品订单时靠这些测试判断插座有没有接对：每一项都写成“表(列)”，建好的业务库里真有这张表这一列。内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../../../core/server/index.js';
import { salesSchemaReferences } from '../../schema/index.js';

test('客户、厂区、产品、订单、订单明细：引用的表和列在业务库里都有', () => {
  const store = new Store(':memory:');
  try {
    const refs = {
      customer: salesSchemaReferences.customer,
      site: salesSchemaReferences.site,
      product: salesSchemaReferences.product,
      order: salesSchemaReferences.order,
      orderLine: salesSchemaReferences.orderLine,
    };
    const tables = Object.values(refs).map((ref) => {
      const [, table, column] = /^(\w+)\((\w+)\)$/.exec(ref) ?? [];
      assert.ok(table && column, ref + ' 写成 表(列)');
      const columns = store.db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map((r) => r.name);
      assert.ok(columns.includes(column), ref + ' 这一列在库里');
      return table;
    });
    assert.deepEqual(tables, ['customers', 'customer_sites', 'products', 'orders', 'order_lines']);
  } finally {
    store.close();
  }
});
