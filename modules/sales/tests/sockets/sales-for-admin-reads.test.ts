// 插座 salesForAdmin 的验收测试：读客户产品订单和进度、客户名、订单的客户、产品归谁，记录搜索按订单上存的名字找订单、产品下过单没有这一组
// （插座在 modules/sales/server/sockets/sales-for-admin.ts）。只经出口拿插座值；全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { salesForAdmin } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';
import { checkCustomerNames, checkOrderCustomers, checkProductOwners, checkRecords, checkTrackOrders } from './shared-reads-checks.js';

function fixture() {
  const base = businessBase(actor);
  const customer = base.customer({ name: '虚构查名客户' });
  const product = base.product({ name: '虚构查名纸箱', customerId: customer.id });
  const loose = base.product({ name: '虚构没定客户纸箱' });
  const order = base.order(customer, [base.line(product, 100)], { supplierName: '虚构供应方' });
  return { store: base.store, product, loose, order };
}

test('几家都有的读法：客户产品订单、送货进度、客户名、订单的客户、产品归谁', () => {
  checkRecords(salesForAdmin.records);
  checkTrackOrders(salesForAdmin.trackOrders, salesForAdmin.records);
  checkCustomerNames(salesForAdmin.customerNames);
  checkOrderCustomers(salesForAdmin.orderCustomers);
  checkProductOwners(salesForAdmin.productOwners);
});

test('orderIdsByStoredNames：订单上存的客户名或供应方有这段文字的', () => {
  const f = fixture();
  try {
    assert.deepEqual(salesForAdmin.orderIdsByStoredNames(f.store.db, '查名客户'), [f.order.id]);
    assert.deepEqual(salesForAdmin.orderIdsByStoredNames(f.store.db, '虚构供应方'), [f.order.id]);
    assert.deepEqual(salesForAdmin.orderIdsByStoredNames(f.store.db, '没有这家'), []);
  } finally {
    f.store.close();
  }
});

test('orderedProductIds：这几个产品里下过单的', () => {
  const f = fixture();
  try {
    assert.deepEqual([...salesForAdmin.orderedProductIds(f.store, [f.product.id, f.loose.id])], [f.product.id]);
    assert.equal(salesForAdmin.orderedProductIds(f.store, []).size, 0);
  } finally {
    f.store.close();
  }
});
