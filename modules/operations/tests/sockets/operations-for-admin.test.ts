// 插座 operationsForAdmin：采购库存交给数据管理服务端的（数据管理里给助手的 records.* 查记录、改记录用）：
// 库存品、流水、采购单的读法，供应商、采购单、库存品的保存和采购单状态动作，找流水、采购明细的供应商、按往来单位筛库存品。
// 重写采购库存时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { z } from 'zod';
import { operationsForAdmin } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase, standardRecords } from '../../../../tests/support/business-base-fixture.js';
import { readAs } from '../../../../tests/support/read-result.js';

function fixture() {
  const base = businessBase(actor);
  const records = standardRecords(base);
  const entries = operationsForAdmin.entries(base.store);
  const purchase = readAs(
    entries.savePurchase(
      {
        supplierId: records.supplier.id,
        orderDate: '2026-10-29',
        status: '待订货',
        lines: [{ ...records.raw, stockItemId: records.raw.id, quantity: '100', unitPrice: '1', priceBasis: 'quantity' }],
      },
      actor,
    ),
    { id: z.number(), version: z.number(), lines: z.array(z.object({ id: z.number() })) },
  );
  return { base, store: base.store, ...records, entries, purchase };
}

test('stock：库存品（带结余）、采购单按编号读，含归档的说明；流水带来源', () => {
  const f = fixture();
  try {
    const stock = operationsForAdmin.stock(f.store);
    assert.deepEqual(stock.items(true, [f.raw.id]).map((i) => [i.id, i.kind]), [[f.raw.id, 'raw']]);
    assert.deepEqual(stock.items().map((i) => i.id).sort(), [f.raw.id, f.finished.id].sort());
    assert.deepEqual(stock.purchases(true, f.purchase.id).map((p) => [p.id, p.baseStatus]), [[f.purchase.id, '待订货']]);
    f.base.stockIn(f.raw, { quantity: '5', date: '2026-10-20' });
    const moved = stock.movements({ itemId: f.raw.id });
    assert.equal(moved.length, 1);
    assert.equal(stock.items(true, f.raw.id)[0].balanceUnits > 0, true, '库存品带结余');
  } finally {
    f.store.close();
  }
});

test('entries：存供应商、库存品，采购单状态动作和采购单页的按钮同一个服务', () => {
  const f = fixture();
  try {
    const supplier = readAs(f.entries.saveSupplier({ name: '虚构新供应商' }, actor), { id: z.number(), version: z.number() });
    const renamed = readAs(f.entries.saveSupplier({ name: '虚构改名供应商', version: supplier.version }, actor, supplier.id), { name: z.string() });
    assert.equal(renamed.name, '虚构改名供应商');
    const item = readAs(f.entries.saveItem({ name: '虚构新纸板', kind: 'raw', unit: '张' }, actor), { kind: z.literal('raw') });
    assert.equal(item.kind, 'raw');
    f.entries.changePurchaseStatus(f.purchase.id, 'confirm', { expectedVersion: f.purchase.version, requestId: randomUUID() }, actor);
    assert.equal(operationsForAdmin.stock(f.store).purchases(true, f.purchase.id)[0].baseStatus, '已订货');
    assert.throws(() => f.entries.changePurchaseStatus(f.purchase.id, 'confirm', { expectedVersion: f.purchase.version, requestId: randomUUID() }, actor));
  } finally {
    f.store.close();
  }
});

test('movementScope：一笔流水的库存品和日期，没有这笔是 undefined；采购明细的供应商', () => {
  const f = fixture();
  try {
    const { movementId } = f.base.stockIn(f.raw, { quantity: '5', date: '2026-10-20' });
    assert.deepEqual(operationsForAdmin.movementScope(f.store, movementId), { itemId: f.raw.id, start: '2026-10-20', end: '2026-10-20' });
    assert.equal(operationsForAdmin.movementScope(f.store, randomUUID()), undefined);
    const lineId = f.purchase.lines[0].id;
    assert.deepEqual([...operationsForAdmin.suppliersOfPurchaseLines(f.store, [lineId])], [[lineId, f.supplier.id]]);
    assert.equal(operationsForAdmin.suppliersOfPurchaseLines(f.store, []).size, 0);
  } finally {
    f.store.close();
  }
});

test('namedVersions、numberedVersions：档案的版本号和名称、订单和采购单的版本号和单号，含归档的，按编号排', () => {
  const f = fixture();
  try {
    f.store.markArchived('suppliers', f.supplier.id, actor.id);
    assert.deepEqual(operationsForAdmin.namedVersions(f.store, 'suppliers'), [{ id: f.supplier.id, version: f.supplier.version, name: f.supplier.name, archived: 1 }]);
    assert.deepEqual(operationsForAdmin.namedVersions(f.store, 'stock_items').map((r) => r.id), [f.raw.id, f.finished.id]);
    assert.deepEqual(operationsForAdmin.namedVersions(f.store, 'customers').map((r) => [r.id, r.archived]), [[f.customer.id, 0]]);
    const order = f.base.order(f.customer, [f.base.line(f.product, 10)]);
    assert.deepEqual(operationsForAdmin.numberedVersions(f.store, 'orders').map((r) => [r.id, r.number]), [[order.id, order.number]]);
    assert.deepEqual(operationsForAdmin.numberedVersions(f.store, 'purchases').map((r) => [r.id, r.archived]), [[f.purchase.id, 0]]);
  } finally {
    f.store.close();
  }
});

test('stockIdsOfParty：原材料看采购过的供应商，成品看产品所属客户；没给条件是 null', () => {
  const f = fixture();
  try {
    assert.deepEqual([...(operationsForAdmin.stockIdsOfParty(f.store, { supplierId: f.supplier.id }) ?? [])], [f.raw.id]);
    assert.deepEqual([...(operationsForAdmin.stockIdsOfParty(f.store, { customerId: f.customer.id }) ?? [])], [], '产品没定客户');
    assert.equal(operationsForAdmin.stockIdsOfParty(f.store, {}), null);
  } finally {
    f.store.close();
  }
});
