// 插座 operationsForFlow 的库存读法：单据流转交给助手的工具经 stock(store) 读库存品、供应商名、成品批次，按产品找成品库存和订单。
// 重写采购库存时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { operationsForFlow } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase, standardRecords } from '../../../../tests/support/business-base-fixture.js';

function fixture() {
  const base = businessBase(actor);
  return { base, store: base.store, ...standardRecords(base) };
}

test('库存品：没归档的完整视图，给了编号只读这几个', () => {
  const f = fixture();
  try {
    const views = operationsForFlow.stock(f.store).views;
    assert.deepEqual(views.items(false).map((i) => i.id).sort(), [f.raw.id, f.finished.id].sort());
    assert.deepEqual(views.items(false, f.raw.id).map((i) => i.name), [f.raw.name]);
    f.store.markArchived('stock_items', f.raw.id, actor.id);
    assert.deepEqual(views.items(false, [f.raw.id, f.finished.id]).map((i) => i.id), [f.finished.id]);
  } finally {
    f.store.close();
  }
});

test('按编号读一个库存品、供应商名：归档的也读得到，没有是 undefined', () => {
  const f = fixture();
  try {
    f.store.markArchived('stock_items', f.raw.id, actor.id);
    f.store.markArchived('suppliers', f.supplier.id, actor.id);
    const stock = operationsForFlow.stock(f.store);
    assert.deepEqual([stock.items(true, f.raw.id)[0]?.name, stock.items(true, f.raw.id)[0]?.unit], [f.raw.name, f.raw.unit]);
    assert.equal(stock.items(true, 999_999)[0], undefined);
    assert.equal(stock.supplierName(f.supplier.id, true), f.supplier.name);
    assert.equal(stock.supplierName(999_999, true), undefined);
  } finally {
    f.store.close();
  }
});

test('成品批次和按产品找成品库存：没有成品库存的产品报 404', () => {
  const f = fixture();
  try {
    assert.equal(operationsForFlow.finishedStockOfProduct(f.store, f.product.id), f.finished.id);
    const batches = operationsForFlow.stock(f.store).stockItemBatches(f.finished.id, {});
    assert.equal(batches.stockItemId, f.finished.id);
    assert.deepEqual(batches.open, []);
    const lone = f.base.product({ name: '虚构没库存的纸箱' });
    assert.throws(() => operationsForFlow.finishedStockOfProduct(f.store, lone.id), (e: unknown) => e instanceof Error && 'status' in e && e.status === 404);
  } finally {
    f.store.close();
  }
});

test('按产品找成品库存编号、订了这些产品的订单', () => {
  const f = fixture();
  try {
    const order = f.base.order(f.customer, [f.base.line(f.product, 10)]);
    assert.deepEqual(operationsForFlow.finishedIdsOfProducts(f.store, [f.product.id]), [f.finished.id]);
    assert.deepEqual(operationsForFlow.finishedIdsOfProducts(f.store, []), []);
    assert.deepEqual(operationsForFlow.orderIdsOfProducts(f.store, [f.product.id]), [order.id]);
    assert.deepEqual(operationsForFlow.orderIdsOfProducts(f.store, [f.product.id + 99]), []);
  } finally {
    f.store.close();
  }
});
