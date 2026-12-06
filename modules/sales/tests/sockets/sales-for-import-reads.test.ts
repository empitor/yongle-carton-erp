// 插座 salesForImport 的验收测试：读客户产品订单、订单号，导入订单前找可能重复的订单、按客户订单号和历史客户名找，删除时读订单号这一组
// （插座在 modules/sales/server/sockets/sales-for-import.ts）。只经出口拿插座值；全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DeletionRow } from '../../../core/server/index.js';
import { salesForImport } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';
import { checkOrderNumbers, checkRecords } from './shared-reads-checks.js';

function fixture() {
  const base = businessBase(actor);
  const customer = base.customer({ name: '虚构圈单客户' });
  const product = base.product({ name: '虚构圈单纸箱' });
  const order = base.order(customer, [base.line(product, 100)], { externalPurchaseOrder: 'PO-虚构-1', supplierName: '虚构供应方' });
  return { store: base.store, customer, order };
}

test('几家都有的读法：客户产品订单、订单号', () => {
  checkRecords(salesForImport.records);
  checkOrderNumbers(salesForImport.orderNumbers);
});

test('duplicateOrderCandidates、ordersWithPurchaseOrder：同客户同客户订单号或同日期交期的，客户订单号找订单', () => {
  const f = fixture();
  try {
    const byNumber = salesForImport.duplicateOrderCandidates(f.store, { mode: 'existing', id: f.customer.id }, { externalPurchaseOrder: 'po-虚构-1' });
    assert.deepEqual(byNumber.map((o) => o.id), [f.order.id], '客户订单号按宽松的键比');
    const byDates = salesForImport.duplicateOrderCandidates(f.store, { mode: 'new', name: '虚构圈单客户' }, { orderDate: '2026-10-01', deliveryDate: '2026-10-30' });
    assert.deepEqual(byDates.map((o) => o.id), [f.order.id]);
    assert.deepEqual(salesForImport.duplicateOrderCandidates(f.store, { mode: 'existing', id: f.customer.id }, { orderDate: '2026-09-01' }), []);
    assert.deepEqual(salesForImport.ordersWithPurchaseOrder(f.store, 'PO-虚构-1').map((o) => o.id), [f.order.id]);
    assert.deepEqual(salesForImport.ordersWithPurchaseOrder(f.store, 'PO-虚构-9'), []);
  } finally {
    f.store.close();
  }
});

test('historyCustomerIds：按历史订单上存的客户名找客户（名字按查重键比）', () => {
  const f = fixture();
  try {
    assert.deepEqual(salesForImport.historyCustomerIds(f.store, ' 虚构圈单客户 '), [f.customer.id]);
    assert.deepEqual(salesForImport.historyCustomerIds(f.store, '虚构别家'), []);
  } finally {
    f.store.close();
  }
});

test('orderNumberForDeletion：删除计算里这张订单的单号，不在里面是 undefined', () => {
  const row: DeletionRow = { __rowid: 1, id: 7, number: 'DD-虚构-7' };
  const byId = { byId: (table: string) => new Map(table === 'orders' ? [[7, row]] : []) };
  assert.equal(salesForImport.orderNumberForDeletion(byId, 7), 'DD-虚构-7');
  assert.equal(salesForImport.orderNumberForDeletion(byId, 8), undefined);
});
