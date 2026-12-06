// 数据管理搜索按记录上的客户名、供应商名也找得到（modules/admin/server/record-index.ts 的 searchIndex）：
// 改成服务端分页前页面上搜的是名称、单号、客户名、供应商名和内部编号，这里逐个模块对上。内存库、虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { ManagedModule } from '../server/record-adapters.js';
import { fixture } from '../../../tests/support/maintenance-fixture.js';
import { saveDoc } from '../../../tests/support/receive-fixture.js';
import { readsOf } from '../../../tests/support/sql-reads.js';
import { recordIndex } from '../server/record-index.js';

type F = ReturnType<typeof fixture>;
/** 搜这个关键字在这个模块列出的编号 */
const searched = (f: F, module: ManagedModule, q: string) =>
  f.dataManagement.list(module, f.who, { q, page: 1 }).records.map((r) => r.record.id);

/** 另一家客户（名称只在客户上）：归它的产品、成品库存、订单和一张送货单；另一家供应商：一张采购单、一张直接到货单 */
function otherParties(f: F) {
  const customer = f.base.customer({ name: '甬北包装' }),
    product = f.base.product({ name: '彩印箱 A1', customerId: customer.id }),
    finished = f.base.finished(product, { name: '彩印箱成品' }, { quantity: '500', date: '2026-10-01' }),
    order = f.base.order(customer, [f.base.line(product, 300)]);
  const delivery = f.base.check(
    f.flow.save('delivery', {
      date: '2026-10-27', customerId: customer.id,
      lines: [{ orderId: order.id, orderLineId: order.lines[0].id, stockId: finished.id, quantity: '100' }],
    }, f.who),
  );
  const supplier = f.base.supplier({ name: '东港纸业' });
  const purchase = f.ops.savePurchase(
    { supplierId: supplier.id, orderDate: '2026-10-01', status: '已订货', lines: [{ stockItemId: f.raw.id, name: f.raw.name, quantity: '50', unit: '张', priceBasis: 'quantity' }] },
    f.who,
  );
  const arrival = f.base.check(saveDoc(f.flow, 'arrival', {
    date: '2026-10-27', supplierId: supplier.id, reference: randomUUID(),
    lines: [{ stockId: f.raw.id, item: { name: f.raw.name, unit: '张' }, quantity: '20' }],
  }, f.who));
  return { customer, product, finished, order, delivery, supplier, purchase, arrival };
}

test('数据管理按客户名搜：产品、成品库存按产品所属客户，订单按客户，送货单按单据上的客户；别家的不出来', () => {
  const f = fixture();
  try {
    f.arrival();
    f.production();
    f.delivery();
    const o = otherParties(f);
    assert.deepEqual(searched(f, 'customers', '甬北'), [o.customer.id]);
    assert.deepEqual(searched(f, 'products', '甬北'), [o.product.id]);
    assert.deepEqual(searched(f, 'stock_items', '甬北'), [o.finished.id]);
    assert.deepEqual(searched(f, 'orders', '甬北'), [o.order.id]);
    assert.deepEqual(searched(f, 'delivery', '甬北'), [o.delivery.id]);
    // 生产任务、完工单上没有往来单位，按客户名搜不出来
    assert.deepEqual(searched(f, 'task', '甬北'), []);
  } finally {
    f.store.close();
  }
});

test('数据管理按供应商名搜：采购单、到货单按供应商；别家的不出来；不分大小写', () => {
  const f = fixture();
  try {
    f.arrival();
    const o = otherParties(f);
    assert.deepEqual(searched(f, 'suppliers', '东港'), [o.supplier.id]);
    assert.deepEqual(searched(f, 'purchases', '东港'), [o.purchase.id]);
    assert.deepEqual(searched(f, 'arrival', '东港'), [o.arrival.id]);
    const latin = f.base.supplier({ name: 'Harbor Paper' });
    const bought = f.ops.savePurchase(
      { supplierId: latin.id, orderDate: '2026-10-02', status: '已订货', lines: [{ stockItemId: f.raw.id, name: f.raw.name, quantity: '5', unit: '张', priceBasis: 'quantity' }] },
      f.who,
    );
    assert.deepEqual(searched(f, 'purchases', 'harbor'), [bought.id]);
  } finally {
    f.store.close();
  }
});

test('数据管理按内部编号搜（编辑窗最下面看得到的那个）', () => {
  const f = fixture();
  try {
    const o = otherParties(f);
    // 客户名里没有数字，搜出来只能是按编号对上的
    assert.deepEqual(searched(f, 'customers', String(o.customer.id)), [o.customer.id]);
  } finally {
    f.store.close();
  }
});

test('库存品目录只读编号和名称，不碰流水（不为每个库存品算一遍结余）', () => {
  const f = fixture();
  try {
    f.arrival();
    const o = otherParties(f);
    const traced = readsOf(f.store, () => recordIndex(f.store, 'stock_items'));
    assert.deepEqual(traced.seen.filter((sql) => /stock_movements/.test(sql)), [], '目录不读流水');
    const labels = new Map(traced.result.map((r) => [r.id, r.label]));
    assert.equal(labels.get(o.finished.id), o.finished.name);
    assert.equal(labels.get(f.raw.id), f.raw.name);
  } finally {
    f.store.close();
  }
});

test('编辑窗的关联候选同一个搜法：打客户名找得到这家的订单', () => {
  const f = fixture();
  try {
    const o = otherParties(f);
    assert.deepEqual(f.dataManagement.refs('orders', f.who, { q: '甬北' }).records.map((r) => r.id), [o.order.id]);
  } finally {
    f.store.close();
  }
});
