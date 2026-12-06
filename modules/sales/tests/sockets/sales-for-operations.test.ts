// 插座 salesForOperations（服务端）的验收测试：读客户产品订单和名字、单号，按客户产品圈订单，产品归谁和客户的产品，
// 档案版本号，删除计算里的编号，整张单的进度（插座在 modules/sales/server/sockets/sales-for-operations.ts）。
// 只经出口拿插座值；全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { salesForOperations as reads } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';
import {
  checkCustomerNames, checkDeletionIds, checkFulfillmentSummary, checkOrderIdsFor, checkOrderNumbers, checkProductOwners, checkRecords,
} from './shared-reads-checks.js';

function fixture() {
  const base = businessBase(actor);
  const customer = base.customer({ name: '虚构查名客户' });
  const product = base.product({ name: '虚构查名纸箱', customerId: customer.id });
  const loose = base.product({ name: '虚构没定客户纸箱' });
  const order = base.order(customer, [base.line(product, 100)]);
  return { store: base.store, customer, product, loose, order };
}

test('几家都有的读法：客户产品订单、客户名、圈订单、订单号、产品归谁、删除计算里的编号、整张单的进度', () => {
  checkRecords(reads.records);
  checkCustomerNames(reads.customerNames);
  checkOrderIdsFor(reads.orderIdsFor);
  checkOrderNumbers(reads.orderNumbers);
  checkProductOwners(reads.productOwners);
  checkDeletionIds(reads.deletionIds);
  checkFulfillmentSummary(reads.fulfillmentSummary);
});

test('productIdsForCustomer：这家客户的产品', () => {
  const f = fixture();
  try {
    assert.deepEqual(reads.productIdsForCustomer(f.store, f.customer.id), [f.product.id]);
  } finally {
    f.store.close();
  }
});

test('版本：全部的版本、名字或单号和归没归档', () => {
  const f = fixture();
  try {
    f.store.markArchived('products', f.loose.id, actor.id);
    assert.deepEqual(
      reads.namedVersions(f.store, 'products').map((r) => [r.id, r.name, r.archived]),
      [[f.product.id, '虚构查名纸箱', 0], [f.loose.id, '虚构没定客户纸箱', 1]],
    );
    assert.deepEqual(reads.namedVersions(f.store, 'customers').map((r) => r.name), ['虚构查名客户']);
    assert.deepEqual(reads.numberedVersions(f.store).map((r) => [r.id, r.number, r.version, r.archived]), [[f.order.id, f.order.number, f.order.version, 0]]);
  } finally {
    f.store.close();
  }
});
