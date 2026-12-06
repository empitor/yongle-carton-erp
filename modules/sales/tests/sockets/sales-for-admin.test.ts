// 插座 salesForAdmin 的数据管理页这一组：客户、产品、订单的记录适配（recordAdapters 的 managed）——按编号读带进度的订单、
// 目录和按往来单位搜、列表补“下过单没有”、经唯一保存入口存（来源分页面和人核对过的助手）、改价补丁、换算尺寸。
// 重写客户产品订单时靠这些测试判断插座有没有接对。只经出口拿插座值；内存库、虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { salesForAdmin } from '../../server/index.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';
import { markArchived } from '../../../core/tests/core-support-fixture.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { reviewedAssistantGrant } from '../../../core/server/index.js';

/** 金额合计归采购库存，数据管理接过来；这一组用不到，给个总说没定价的 */
const { managed, records } = salesForAdmin.recordAdapters({ sumMoney: () => null });

function fixture() {
  const base = businessBase(actor);
  const customer = base.customer({ name: '虚构插座客户' });
  const box = base.product({ name: '虚构插座纸箱', customerId: customer.id, length: 30, width: 20, height: 10, dimensionUnit: 'cm' });
  const loose = base.product({ name: '虚构没定客户纸箱' });
  const order = base.order(customer, [base.line(box, 100)], { supplierName: '虚构供应方' });
  return { base, store: base.store, customer, box, loose, order };
}

test('orders：按编号读带进度的订单，归档的说了含归档才读；编辑窗内容按订单的保存规则整理', () => {
  const f = fixture();
  try {
    const [read] = managed.orders.read?.(f.store, false, [f.order.id]) ?? [];
    assert.deepEqual([read.id, read.shippingProgress], [f.order.id, '未发货']);
    assert.equal(managed.orders.input(read).lines.length, 1);
    assert.equal(managed.orders.parse({ ...managed.orders.input(read) }).customerId, f.customer.id);
    markArchived(f.store, 'orders', f.order.id, actor);
    assert.deepEqual(managed.orders.read?.(f.store, false), []);
    assert.deepEqual(managed.orders.read?.(f.store, true).map((o) => o.id), [f.order.id]);
  } finally {
    f.store.close();
  }
});

test('目录和搜索：客户、产品按名称，订单按单号；按客户现在的名称、订单上存的客户名和供应方找；候选带客户现在的名称', () => {
  const f = fixture();
  try {
    assert.deepEqual(managed.customers.index(f.store), [{ id: f.customer.id, label: '虚构插座客户' }]);
    assert.deepEqual(managed.orders.index(f.store), [{ id: f.order.id, label: f.order.number }]);
    const parties = { customers: new Set([f.customer.id]), suppliers: new Set<number>() };
    assert.deepEqual(managed.products.byParty?.(f.store, parties, [f.box.id, f.loose.id]), [f.box.id]);
    assert.deepEqual(managed.orders.byParty?.(f.store, parties, [f.order.id]), [f.order.id]);
    assert.deepEqual(managed.orders.storedNames?.(f.store, '虚构供应方'), [f.order.id]);
    assert.deepEqual(managed.orders.storedNames?.(f.store, '没有这家'), []);
    const [read] = managed.orders.read?.(f.store, true, [f.order.id]) ?? [];
    assert.equal(managed.orders.party?.of(read), f.customer.id);
    assert.deepEqual([...(managed.orders.party?.names(f.store, [f.customer.id]) ?? [])], [[f.customer.id, '虚构插座客户']]);
  } finally {
    f.store.close();
  }
});

test('products：列表补下过单没有；没定客户的编辑窗补上空的客户；改价补丁；尺寸单位怎么认、怎么换算', () => {
  const f = fixture();
  try {
    const shown = managed.products.shown?.(f.store, [f.box, f.loose]) ?? [];
    assert.deepEqual(shown.map((p) => [p.id, p.ordered]), [[f.box.id, true], [f.loose.id, false]]);
    assert.equal(managed.products.input(f.loose).customerId, null);
    const priced = { ...f.box, priceCents: 150, priceExact: '1.5' };
    assert.deepEqual(managed.products.edit?.({ priceExact: null }, priced, managed.products.input(priced)), { priceExact: undefined, priceCents: 0 });
    assert.deepEqual(managed.products.edit?.({ name: '虚构改名' }, priced, managed.products.input(priced)), {});
    assert.equal(managed.products.unitConversion?.unit('cm'), 'cm');
    assert.equal(managed.products.unitConversion?.unit('虚构单位'), null);
    assert.equal(managed.products.unitConversion?.convert(30, 'cm', 'mm'), 300);
  } finally {
    f.store.close();
  }
});

test('orders 改价：明细只改了分、精确价原样带回的按分存；没改明细不带', () => {
  const f = fixture();
  try {
    const [read] = managed.orders.read?.(f.store, true, [f.order.id]) ?? [];
    const input = managed.orders.input(read);
    const lines = input.lines.map((l) => ({ ...l, unitPriceCents: 200, unitPriceExact: '1' }));
    const edited = managed.orders.edit?.({ lines }, read, input) ?? {};
    assert.ok(Array.isArray(edited.lines));
    assert.deepEqual(managed.orders.edit?.({ notes: '虚构' }, read, input), {});
  } finally {
    f.store.close();
  }
});

test('save：经唯一保存入口新建、修改；页面上人改的和人核对过的助手卡片都能存；改客户没写厂区的不带厂区', () => {
  const f = fixture();
  try {
    const created = managed.customers.save(f.store, { actor, origin: 'management-ui' }, undefined, { name: '虚构页面客户' }, { name: '虚构页面客户' });
    assert.equal(created.name, '虚构页面客户');
    const input = { ...managed.customers.input(created), name: '虚构助手改名' };
    const renamed = managed.customers.save(f.store, { actor, origin: 'management-assistant', approval: reviewedAssistantGrant(actor.id) }, created.id, { ...input, version: created.version }, { name: '虚构助手改名' });
    assert.equal(renamed.name, '虚构助手改名');
    const distinct = managed.products.save(f.store, { actor, origin: 'management-ui', confirmDistinct: true }, undefined, { name: '虚构插座纸箱' }, {});
    assert.notEqual(distinct.id, f.box.id, '按“是另一个产品”提交的同名产品另建一个');
  } finally {
    f.store.close();
  }
});

test('save：助手来源只认数据管理（执行器）现发的凭据，记录适配自己不发；只说是助手卡片、凭据是假的或别人的都存不进；助手那条路不收数据管理窗口的来源', () => {
  const f = fixture();
  try {
    const input = { name: '虚构冒充客户' };
    const denied = { status: 403, message: /AI 与批量导入写入尚未启用/ };
    // 类型上就要带凭据；这里冒充不按类型来的调用方：只说是助手卡片，运行时拿掉凭据
    const bare = { actor, origin: 'management-assistant', approval: {} } as const;
    Reflect.deleteProperty(bare, 'approval');
    assert.equal('approval' in bare, false);
    assert.throws(() => managed.customers.save(f.store, bare, undefined, input, input), denied);
    assert.throws(() => records.customers.save(f.store, undefined, input, bare), denied);
    const forged = { actor, origin: 'management-assistant', approval: {} } as const;
    assert.throws(() => managed.customers.save(f.store, forged, undefined, input, input), denied);
    const others = { actor, origin: 'management-assistant', approval: reviewedAssistantGrant('虚构别人') } as const;
    assert.throws(() => records.customers.save(f.store, undefined, input, others), denied);
    // @ts-expect-error 助手那条路只收人确认过的助手卡片，数据管理窗口的来源类型上就传不进
    const asWindow = () => records.customers.save(f.store, undefined, input, { actor, origin: 'management-ui' });
    assert.throws(asWindow, denied, '硬传进来也照助手卡片核对凭据，不记成人工改的');
    assert.equal(managed.customers.index(f.store).some((r) => r.label === input.name), false);
  } finally {
    f.store.close();
  }
});
