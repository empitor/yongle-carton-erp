// 插座 salesForFinanceFacts 的验收测试：客户名和选项、订单的客户，日期段里算数的订单表头
// （插座在 modules/sales/server/sockets/sales-for-finance-facts.ts）。只经出口拿插座值；全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { salesForFinanceFacts as reads } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';
import { checkCustomerNames, checkOrderCustomers } from './shared-reads-checks.js';

function fixture() {
  const base = businessBase(actor);
  const customer = base.customer({ name: '虚构圈单客户' });
  const order = base.order(customer, [base.line(base.product({ name: '虚构圈单纸箱' }), 100)]);
  return { store: base.store, customer, order };
}

test('客户：名字（键照给的）、订单的客户', () => {
  checkCustomerNames(reads.customerNames);
  checkOrderCustomers(reads.orderCustomers);
});

test('customerOptions：没归档的客户，归档的不进选项', () => {
  const f = fixture();
  try {
    assert.deepEqual(reads.customerOptions(f.store.db), [{ id: f.customer.id, name: '虚构圈单客户' }]);
    f.store.markArchived('customers', f.customer.id, actor.id);
    assert.deepEqual(reads.customerOptions(f.store.db), []);
  } finally {
    f.store.close();
  }
});

test('ordersBetween：日期段里算数的订单表头', () => {
  const f = fixture();
  try {
    const [head] = reads.ordersBetween(f.store.db, '2026-10-01', '2026-10-31');
    assert.deepEqual([head.id, head.number, head.order_date, head.customer_name, head.status], [f.order.id, f.order.number, '2026-10-01', '虚构圈单客户', '已确认']);
    assert.equal(head.total_cents, 10000);
    assert.deepEqual(reads.ordersBetween(f.store.db, '2026-11-01', '2026-11-30'), []);
  } finally {
    f.store.close();
  }
});
