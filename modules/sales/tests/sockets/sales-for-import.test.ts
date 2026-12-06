// 插座 salesForImport：客户产品订单交给识别导入服务端的读法（客户、产品、订单，订单带送货和备料进度）。
// 识别导入的订单导入命令按它读档案和导入出来的订单；重写客户产品订单时靠这些测试判断插座有没有接对。内存库、虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { salesForImport } from '../../server/index.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';
import { markArchived } from '../../../core/tests/core-support-fixture.js';
import { actor } from '../../../../tests/support/actor-fixture.js';

function scene() {
  const base = businessBase(actor);
  const customer = base.customer({ name: '虚构插座客户' });
  const box = base.product({ name: '虚构插座纸箱甲', customerId: customer.id });
  const other = base.product({ name: '虚构插座纸箱乙' });
  const order = base.order(customer, [base.line(box, 100), base.line(other, 50)]);
  return { base, customer, box, other, order };
}

test('records：按库读客户、产品、订单；不含归档的是默认，要归档的说明；ids 给了只读这几个产品', () => {
  const { base, customer, box, other, order } = scene();
  try {
    const read = salesForImport.records(base.store);
    assert.deepEqual(read.products().map((p) => p.name).sort(), ['虚构插座纸箱乙', '虚构插座纸箱甲'].sort());
    assert.deepEqual(read.products(false, [other.id]).map((p) => p.id), [other.id]);
    assert.equal(read.customer(customer.id)?.name, '虚构插座客户');
    assert.equal(read.customer(customer.id + 100), undefined, '没有这位客户是 undefined');
    const found = read.order(order.id);
    assert.equal(found?.customerId, customer.id);
    assert.deepEqual(found?.lines.map((l) => l.productId), [box.id, other.id]);
    markArchived(base.store, 'products', box.id, actor);
    assert.deepEqual(read.products().map((p) => p.id), [other.id], '归档的产品默认不读');
    assert.deepEqual(read.products(true, [box.id]).map((p) => p.name), ['虚构插座纸箱甲'], '说了含归档才读得到');
  } finally {
    base.store.close();
  }
});

test('trackedOrder：订单带上送货和备料进度（和订单页同一份）；没有这张是 undefined，归档的说了才读', () => {
  const { base, order } = scene();
  try {
    const tracked = salesForImport.trackedOrder(base.store, order.id);
    assert.equal(tracked?.number, order.number);
    assert.equal(tracked?.lines.length, 2);
    assert.equal(tracked?.materialProgress, 'none', '还没备料');
    assert.deepEqual(tracked?.lines.map((l) => [l.shippedQuantity, l.remainingQuantity]), [[0, 100], [0, 50]], '每行带送货进度');
    assert.equal(salesForImport.trackedOrder(base.store, order.id + 100), undefined);
    markArchived(base.store, 'orders', order.id, actor);
    assert.equal(salesForImport.trackedOrder(base.store, order.id), undefined, '归档的默认不读');
    assert.equal(salesForImport.trackedOrder(base.store, order.id, true)?.id, order.id);
  } finally {
    base.store.close();
  }
});
