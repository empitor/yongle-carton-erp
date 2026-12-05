// 数据管理搜索逐类对上改成服务端分页前（00c43b57）页面上搜的几项：名称、单号、客户名、供应商名、内部编号
// （记录上有哪几项就搜哪几项）；客户、供应商改名后，旧单据上记的旧名称和现在的名称都找得到。内存库、虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { ManagedModule } from '../server/managed-records.js';
import { fixture } from '../../../tests/support/maintenance-fixture.js';
import { saveDoc } from '../../../tests/support/receive-fixture.js';
import { sales, saveBusinessRecord } from '../../sales/server/index.js';
import { buildRefs } from '../web/record-refs.js';

type F = ReturnType<typeof fixture>;
/** 搜这个关键字在这个模块列出的编号 */
const searched = (f: F, module: ManagedModule, q: string) =>
  f.dataManagement.list(module, f.who, { q, page: 1 }).records.map((r) => r.record.id);
/** 编辑窗关联候选按这个关键字搜到的编号 */
const refs = (f: F, module: ManagedModule, q: string) => f.dataManagement.refs(module, f.who, { q }).records.map((r) => r.id);
/** 候选上这几项的值（各模块的记录类型不同，按名字取） */
const namesOn = (record: object, ...keys: string[]) => {
  const all = new Map<string, unknown>(Object.entries(record));
  return keys.map((k) => all.get(k));
};

/** 一家客户的产品、成品库存、订单（供应方另写）和一张已出库送货单；一家供应商的采购单和一张已入库到货单 */
function parties(f: F, names = { customer: '甬北包装', supplier: '东港纸业' }) {
  const customer = f.base.customer({ name: names.customer }),
    product = f.base.product({ name: '彩印箱 A1', customerId: customer.id }),
    finished = f.base.finished(product, {}, { quantity: '500', date: '2026-10-01' }),
    order = f.base.order(customer, [f.base.line(product, 300)], { supplierName: '江东纸箱供应部' });
  const delivery = f.base.check(
    f.flow.save('delivery', {
      date: '2026-10-27', customerId: customer.id,
      lines: [{ orderId: order.id, orderLineId: order.lines[0].id, stockId: finished.id, quantity: '100' }],
    }, f.who),
  );
  const supplier = f.base.supplier({ name: names.supplier });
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

/** 客户改名（本机管理员改档案，和数据管理保存同一条路） */
function renameCustomer(f: F, id: number, name: string) {
  const current = sales(f.store).customers(true, [id])[0];
  saveBusinessRecord(f.store, { entity: 'customers', action: 'update', id, input: { ...current, name } }, {
    source: 'manual-ui', operatorId: f.who.id, superAdminMode: true, actor: f.who,
  });
}

test('客户、供应商改名后：旧单据用旧名称、新名称都搜得到（订单、送货单、采购单、到货单，关联候选也一样）', () => {
  const f = fixture();
  try {
    const o = parties(f);
    renameCustomer(f, o.customer.id, '海曙纸品');
    f.ops.saveSupplier({ ...f.ops.suppliers(true, [o.supplier.id])[0], name: '镇海纸业' }, f.who, o.supplier.id);
    for (const q of ['甬北', '海曙']) {
      assert.deepEqual(searched(f, 'orders', q), [o.order.id], '订单按 ' + q);
      assert.deepEqual(searched(f, 'delivery', q), [o.delivery.id], '送货单按 ' + q);
      assert.deepEqual(refs(f, 'orders', q), [o.order.id], '订单候选按 ' + q);
    }
    for (const q of ['东港', '镇海']) {
      assert.deepEqual(searched(f, 'purchases', q), [o.purchase.id], '采购单按 ' + q);
      assert.deepEqual(searched(f, 'arrival', q), [o.arrival.id], '到货单按 ' + q);
      assert.deepEqual(refs(f, 'purchases', q), [o.purchase.id], '采购单候选按 ' + q);
    }
  } finally {
    f.store.close();
  }
});

test('每类改前搜得到的几项现在都搜得到：名称、单号、客户名、供应商名（订单的供应方）、内部编号', () => {
  const f = fixture();
  try {
    f.arrival();
    const task = f.task(),
      production = f.production(task.id),
      shipped = f.delivery();
    const o = parties(f);
    const numberOf = (module: ManagedModule, id: number) =>
      String(namesOn(f.dataManagement.list(module, f.who, {}).records.find((r) => r.record.id === id)?.record ?? {}, 'number')[0]);
    const cases: [ManagedModule, string, number][] = [
      ['customers', '甬北', o.customer.id],
      ['products', '彩印箱 A1', o.product.id],
      ['products', '甬北', o.product.id],
      ['orders', numberOf('orders', o.order.id), o.order.id],
      ['orders', '甬北', o.order.id],
      ['orders', '江东纸箱供应部', o.order.id],
      ['suppliers', '东港', o.supplier.id],
      ['purchases', numberOf('purchases', o.purchase.id), o.purchase.id],
      ['purchases', '东港', o.purchase.id],
      ['stock_items', '彩印箱 A1', o.finished.id],
      ['stock_items', '甬北', o.finished.id],
      ['arrival', numberOf('arrival', o.arrival.id), o.arrival.id],
      ['arrival', '东港', o.arrival.id],
      ['task', numberOf('task', task.id), task.id],
      ['production', numberOf('production', production.id), production.id],
      ['delivery', numberOf('delivery', shipped.id), shipped.id],
      ['delivery', '甬北', o.delivery.id],
    ];
    for (const [module, q, id] of cases) assert.deepEqual(searched(f, module, q), [id], module + ' 按 ' + q);
    // 内部编号：每类都按编号找得到（关键字是编号，结果里有这一条）
    for (const [module, , id] of cases) assert.ok(searched(f, module, String(id)).includes(id), module + ' 按内部编号 ' + id);
  } finally {
    f.store.close();
  }
});

test('关联候选带往来单位现在的名称：改名后打新名称搜到的旧订单、旧采购明细，下拉本地筛也留着', () => {
  const f = fixture();
  try {
    const o = parties(f);
    renameCustomer(f, o.customer.id, '海曙纸品');
    f.ops.saveSupplier({ ...f.ops.suppliers(true, [o.supplier.id])[0], name: '镇海纸业' }, f.who, o.supplier.id);
    const orders = f.dataManagement.refs('orders', f.who, { ids: [o.order.id] }).records,
      purchases = f.dataManagement.refs('purchases', f.who, { ids: [o.purchase.id] }).records;
    assert.deepEqual(orders.map((r) => namesOn(r, 'customerName', 'currentPartyName')), [['甬北包装', '海曙纸品']]);
    assert.deepEqual(purchases.map((r) => namesOn(r, 'supplierName', 'currentPartyName')), [['东港纸业', '镇海纸业']]);
    // 下拉按名称、小字和 keywords 筛：小字是单据上记的旧名称，新名称在 keywords 里
    const built = buildRefs({ orders, purchases });
    assert.deepEqual(built.orders?.map((x) => [x.hint?.includes('甬北包装'), x.keywords]), [[true, '海曙纸品 江东纸箱供应部']]);
    assert.deepEqual(built.purchaseLines?.map((x) => [x.hint?.includes('东港纸业'), x.keywords]), [[true, '镇海纸业']]);
    // 别的模块的候选不带
    assert.equal(namesOn(f.dataManagement.refs('customers', f.who, { ids: [o.customer.id] }).records[0], 'currentPartyName')[0], undefined);
  } finally {
    f.store.close();
  }
});

test('单据上记的客户名、供应商名带全角字母：改名后打小写的全角字母，订单、送货单、采购单、到货单都搜得到（同一套转小写）', () => {
  const f = fixture();
  try {
    const o = parties(f, { customer: '甬北ＡＢ包装', supplier: '东港ＣＤ纸业' });
    renameCustomer(f, o.customer.id, '海曙纸品');
    f.ops.saveSupplier({ ...f.ops.suppliers(true, [o.supplier.id])[0], name: '镇海纸业' }, f.who, o.supplier.id);
    assert.deepEqual(searched(f, 'orders', 'ａｂ包装'), [o.order.id], '订单');
    assert.deepEqual(searched(f, 'delivery', 'ａｂ包装'), [o.delivery.id], '送货单');
    assert.deepEqual(searched(f, 'purchases', 'ｃｄ纸业'), [o.purchase.id], '采购单');
    assert.deepEqual(searched(f, 'arrival', 'ｃｄ纸业'), [o.arrival.id], '到货单');
  } finally {
    f.store.close();
  }
});
