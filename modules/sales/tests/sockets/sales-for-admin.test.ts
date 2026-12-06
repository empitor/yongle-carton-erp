// 插座 salesForAdmin：客户产品订单交给数据管理服务端的（数据管理里给助手的 records.* 查记录、改记录用）：按库读订单、
// 订单状态动作、客户产品订单的唯一保存入口（来源记成人核对过的助手）、改客户时交给保存入口的内容。
// 重写客户产品订单时靠这些测试判断插座有没有接对。内存库、虚构数据。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { reviewedAssistantGrant } from '../../../core/server/index.js';
import { salesForAdmin } from '../../server/index.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';
import { markArchived } from '../../../core/tests/core-support-fixture.js';
import { actor } from '../../../../tests/support/actor-fixture.js';

const reviewed = { source: 'reviewed-assistant', operatorId: actor.id, actor, approval: reviewedAssistantGrant(actor.id) } as const;

test('orders：按编号读一张、几张；归档的默认不读，说了含归档才读', () => {
  const base = businessBase(actor);
  try {
    const customer = base.customer({ name: '虚构插座客户' });
    const box = base.product({ name: '虚构插座纸箱', customerId: customer.id });
    const first = base.order(customer, [base.line(box, 100)]);
    const second = base.order(customer, [base.line(box, 20)]);
    const read = salesForAdmin.records(base.store);
    assert.equal(read.order(first.id)?.customerId, customer.id);
    assert.equal(read.order(first.id + 100), undefined, '没有这张是 undefined');
    assert.deepEqual(read.ordersByIds([second.id, first.id]).map((o) => o.id).sort(), [first.id, second.id].sort());
    markArchived(base.store, 'orders', first.id, actor);
    assert.equal(read.order(first.id), undefined, '归档的默认不读');
    assert.equal(read.order(first.id, true)?.id, first.id);
    assert.deepEqual(read.ordersByIds([first.id, second.id]).map((o) => o.id), [second.id]);
    assert.deepEqual(read.ordersByIds([first.id], true).map((o) => o.id), [first.id]);
  } finally {
    base.store.close();
  }
});

test('changeOrderStatus：和订单详情的按钮同一个状态动作，版本对不上拒绝', () => {
  const base = businessBase(actor);
  try {
    const customer = base.customer({ name: '虚构状态客户' });
    const order = base.order(customer, [base.line(base.product({ name: '虚构状态纸箱' }), 10)]);
    assert.throws(() => salesForAdmin.changeOrderStatus(base.store, order.id, 'revert', { expectedVersion: order.version + 1, requestId: randomUUID() }, actor));
    salesForAdmin.changeOrderStatus(base.store, order.id, 'revert', { expectedVersion: order.version, requestId: randomUUID() }, actor);
    assert.equal(salesForAdmin.records(base.store).order(order.id)?.status, '待确认');
  } finally {
    base.store.close();
  }
});

test('saveBusinessRecord：经唯一保存入口新建、修改；核对凭证对不上就拒绝', () => {
  const base = businessBase(actor);
  try {
    const created = salesForAdmin.saveBusinessRecord(base.store, { entity: 'customers', action: 'create', input: { name: '虚构核对客户' } }, reviewed);
    assert.equal(created.name, '虚构核对客户');
    const renamed = salesForAdmin.saveBusinessRecord(
      base.store,
      { entity: 'customers', action: 'update', id: created.id, input: { ...created, name: '虚构核对客户乙' } },
      reviewed,
    );
    assert.equal(renamed.name, '虚构核对客户乙');
    assert.throws(() =>
      salesForAdmin.saveBusinessRecord(base.store, { entity: 'customers', action: 'create', input: { name: '虚构没凭证' } }, { ...reviewed, approval: {} }),
    );
    const manual = salesForAdmin.saveBusinessRecord(
      base.store,
      { entity: 'customers', action: 'create', input: { name: '虚构页面客户' } },
      { source: 'manual-ui', operatorId: actor.id, actor, superAdminMode: true },
    );
    assert.equal(manual.name, '虚构页面客户', '数据管理页面上人改的记成 manual-ui');
  } finally {
    base.store.close();
  }
});

test('customerPatchInput：补丁没写收货厂区的不带厂区，写了的照写', () => {
  const merged = { name: '虚构客户', sites: [{ name: '虚构厂区' }] };
  assert.equal('sites' in salesForAdmin.customerPatchInput(merged, { name: '虚构客户' }), false);
  assert.deepEqual(salesForAdmin.customerPatchInput(merged, { sites: [] }).sites, [{ name: '虚构厂区' }]);
});

test('按发货进度、范围、状态筛订单：取值和判断与页面订单列表同一份', () => {
  assert.deepEqual([...salesForAdmin.shippingProgresses], ['未发货', '部分发货', '已发完']);
  assert.deepEqual([...salesForAdmin.orderViews], ['current', 'pending', 'history']);
  const partly = { status: '生产中', shippingProgress: '部分发货' } as const;
  assert.equal(salesForAdmin.orderStatusMatches(partly, '部分发货'), true, '按显示状态认');
  assert.equal(salesForAdmin.orderStatusMatches(partly, '生产中'), false, '不认存的状态');
  assert.equal(salesForAdmin.orderStatusMatches(partly, undefined), true, '没给状态都算');
  const cancelled = { orderDate: '2026-01-05', status: '已取消' } as const;
  assert.equal(salesForAdmin.orderInRange(cancelled, { view: 'pending' }), false, '已结束的不在待处理里');
  assert.equal(salesForAdmin.orderInRange(cancelled, { start: '2026-02-01' }), false, '早于起始日');
  assert.equal(salesForAdmin.orderInRange({ orderDate: '2026-01-05', status: '生产中' } as const, { view: 'current', start: '2026-02-01', retainPending: true }), true, '没办完的留着');
});

test('改产品价格的补丁：清空精确价存成没定价，按分改去掉旧精确价，没动价格不带', () => {
  const priced = { priceCents: 150, priceExact: '1.5' };
  assert.deepEqual(salesForAdmin.productPricePatch({ priceExact: null }, priced), { priceExact: undefined, priceCents: 0 });
  assert.deepEqual(salesForAdmin.productPricePatch({ priceCents: 200 }, priced), { priceExact: undefined });
  assert.deepEqual(salesForAdmin.productPricePatch({ name: '虚构纸箱' }, priced), {});
  const keys = { exact: 'priceExact', cents: 'priceCents' };
  assert.equal(salesForAdmin.priceEdit({ priceExact: '' }, priced, keys), 'clear');
  assert.equal(salesForAdmin.priceEdit({ priceCents: 200 }, priced, keys), 'cents');
  assert.equal(salesForAdmin.priceEdit({ priceExact: '2' }, priced, keys), 'keep');
});
