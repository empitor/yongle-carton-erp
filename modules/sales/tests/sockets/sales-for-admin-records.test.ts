// 插座 salesForAdmin 的助手 records.* 这一组：客户、产品、订单的记录适配（recordAdapters 的 records、filters、allocation）——
// 订单按状态、范围筛（和页面订单列表同一份）、状态叫法写错说清、改状态和订单详情的按钮同一个动作、助手确认的保存、
// 交给录入结构前补全、已发货标高风险、汇总（金额合计交给数据管理给的 sumMoney）、按订单算用料张数。只经出口拿插座值；内存库、虚构数据。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { salesForAdmin } from '../../server/index.js';
import { reviewedAssistantGrant } from '../../../core/server/index.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';
import { actor } from '../../../../tests/support/actor-fixture.js';

/** 数据管理给的金额合计：这里记下交过来的金额，回一个虚构的合计 */
const summed: (string | null)[][] = [];
const { managed, records, filters, allocation } = salesForAdmin.recordAdapters({
  sumMoney: (values) => {
    summed.push(values);
    return '虚构合计';
  },
});

/** 通用的判断（订单自己判断状态、待办、日期范围，不看它） */
const base = { status: false, pending: null, inView: null };
/** 汇总时数据管理给的：库、筛选条件、这一页 */
const at = (store: ReturnType<typeof fixture>['store']) => ({ store, filters: {}, page: { offset: 0, limit: 10 } });

function fixture() {
  const base = businessBase(actor);
  const customer = base.customer({ name: '虚构记录客户' });
  const box = base.product({ name: '虚构记录纸箱', customerId: customer.id });
  const order = base.order(customer, [base.line(box, 100)]);
  const rows = () => (managed.orders.read?.(base.store, true) ?? []).map((o) => ({ ...o, archived: false }));
  return { base, store: base.store, customer, box, order, rows };
}

test('订单筛选：取值和判断与页面订单列表同一份；状态只认页面上的叫法，写错了说清能用哪些', () => {
  assert.deepEqual([...filters.shippingProgresses], ['未发货', '部分发货', '已发完']);
  assert.deepEqual([...filters.orderViews], ['current', 'pending', 'history']);
  assert.equal(typeof filters.searchMax, 'number');
  const f = fixture();
  try {
    const [order] = f.rows();
    const { specific } = records.orders;
    assert.ok(specific);
    const partly = { ...order, status: '生产中', shippingProgress: '部分发货', orderDate: '2026-01-05' } satisfies typeof order;
    assert.equal(specific(partly, { status: '部分发货' }, base).status, true, '按显示状态认');
    assert.equal(specific(partly, { status: '生产中' }, base).status, false, '不认存的状态');
    assert.equal(specific({ ...partly, status: '已取消' }, { view: 'pending' }, base).inView, false, '已结束的不在待处理里');
    assert.equal(specific({ ...partly, status: '已取消' }, { start: '2026-02-01' }, base).inView, false, '早于起始日');
    assert.ok(records.orders.statuses?.includes('部分发货'));
    assert.throws(() => records.orders.checkStatus?.('虚构状态'), /订单状态没有“虚构状态”。可用的状态：/);
    assert.doesNotThrow(() => records.orders.checkStatus?.('部分发货'));
    assert.equal(records.products.extra?.({ ...f.box, archived: false }, { unassigned: true }), false, '只看没定客户的产品');
  } finally {
    f.store.close();
  }
});

test('改订单状态：和订单详情的按钮同一个状态动作，版本对不上拒绝；改不成单据派生的状态', () => {
  const f = fixture();
  try {
    const status = records.orders.status;
    assert.ok(status);
    const now = status.current(f.store, f.order.id);
    assert.deepEqual(now, { from: '已确认', version: f.order.version });
    const revert = status.change('已确认', '待确认');
    assert.ok(revert);
    assert.throws(() => revert(f.store, f.order.id, { expectedVersion: f.order.version + 1, requestId: randomUUID() }, actor));
    revert(f.store, f.order.id, { expectedVersion: f.order.version, requestId: randomUUID() }, actor);
    assert.equal(status.current(f.store, f.order.id)?.from, '待确认');
    assert.equal(status.change('已确认', '生产中'), null);
    assert.equal(status.current(f.store, f.order.id + 99), undefined);
  } finally {
    f.store.close();
  }
});

test('助手确认的保存记成人核对过的助手；交给录入结构前补全厂区、价格、明细的分；已发货的标高风险；链接直接打开那一条', () => {
  const f = fixture();
  try {
    /** 数据管理（执行器）交来的：人确认过的助手卡片，带它现发的凭据 */
    const how = { actor, origin: 'management-assistant', approval: reviewedAssistantGrant(actor.id) } as const;
    const created = records.customers.save(f.store, undefined, { name: '虚构助手客户' }, how);
    assert.equal(created.name, '虚构助手客户');
    const { candidate } = records.customers;
    assert.ok(candidate);
    assert.equal('sites' in candidate({ name: '虚构', sites: [{ name: '虚构厂区' }] }, { name: '虚构' }, undefined), false, '补丁没写厂区的不带厂区');
    const priced = { ...f.box, priceCents: 150, priceExact: '1.5', archived: false };
    assert.deepEqual(records.products.candidate?.({ name: '虚构' }, { priceExact: null }, priced), { name: '虚构', priceExact: undefined, priceCents: 0 });
    const line = { productId: f.box.id, quantity: 1, unitPriceExact: '1.5' };
    assert.deepEqual(records.orders.candidate?.({ lines: [line] }, {}, undefined), { lines: [{ ...line, unitPriceCents: 150 }] });
    const [row] = f.rows();
    assert.equal(records.orders.highRisk?.(row, {}), false);
    assert.equal(records.orders.highRisk?.(row, { status: '已发货' }), true);
    assert.equal(records.orders.link({ id: f.order.id }), '#orders?order=' + f.order.id);
    assert.equal(records.customers.link({ id: created.id, archived: true }), '#customers?record=' + created.id + '&archived=1');
    assert.deepEqual([records.customers.record, records.products.name, records.orders.name], ['customers', '产品', '订单']);
    assert.match(records.products.dependencies?.customerId ?? '', /所属客户/);
    assert.ok(records.products.save(f.store, undefined, { name: '虚构另一个纸箱' }, how).id > 0);
    assert.equal(records.orders.save(f.store, f.order.id, { ...managed.orders.input(row), version: row.version, notes: '虚构备注' }, how).notes, '虚构备注');
  } finally {
    f.store.close();
  }
});

test('汇总：订单的只数和按客户分，金额交给数据管理给的 sumMoney；产品给定价情况；按订单算用料张数', () => {
  const f = fixture();
  try {
    summed.length = 0;
    const metrics = records.orders.metrics?.(f.rows(), at(f.store));
    assert.ok(metrics && typeof metrics === 'object' && 'amount' in metrics && 'quantity' in metrics);
    assert.deepEqual([metrics.amount, metrics.quantity], ['虚构合计', 100]);
    assert.ok(summed.length > 0, '金额合计交给 sumMoney');
    assert.ok(records.products.metrics?.([{ ...f.box, archived: false }], at(f.store)));
    const asked = allocation.schema.parse({ orderId: f.order.id, unitsPerSheet: 3, mode: 'per-product' });
    const sheets = allocation.allocate(f.store, asked);
    assert.ok(sheets && typeof sheets === 'object' && 'requiredSheets' in sheets);
    assert.equal(sheets.requiredSheets, 34, '100 只每张 3 只向上取整');
    assert.throws(() => allocation.allocate(f.store, { ...asked, orderId: f.order.id + 99 }), /客户订单不存在/);
  } finally {
    f.store.close();
  }
});
