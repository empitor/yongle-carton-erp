// 客户、产品、订单列表服务与整张保存状态保护（modules/sales/server/record-lists.ts、save-order.ts）。内存库、虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildDashboard, periodOrders } from '../../overview/server/index.js';
import { customerList, orderList, productList } from '../server/record-lists.js';
import { assertOrderStatusKept } from '../server/save-order.js';
import { salesSearch } from '../shared/index.js';
import { pageActor } from '../../../tests/support/actor-fixture.js';
import { businessBase, manualWrite } from '../../../tests/support/business-base-fixture.js';
import { businessFixture } from '../../../tests/support/flow-fixture.js';
import { salesWrites } from '../../../tests/support/sales-writes.js';
import { auditRows } from '../../core/tests/core-support-fixture.js';

const actor = pageActor({ id: 'fictional-status-user', name: '虚构状态操作员', permissions: ['business:edit'], role: 'admin' as const });

const failsWith =
  (code: number, message: RegExp) =>
  (e: unknown) =>
    typeof e === 'object' && e !== null && 'status' in e && e.status === code && e instanceof Error && message.test(e.message);

test('客户、产品、订单列表和手工保存：直接调客户产品订单的服务，不经接口；手工保存版本不对整笔不落库', () => {
  const f = businessFixture();
  try {
    const list = orderList(f.store, { withMetrics: '1', status: '已确认' }, false);
    assert.ok(!Array.isArray(list), '带 withMetrics 是分页结果');
    assert.deepEqual(list.rows.map((o) => o.id), [f.order.id]);
    assert.deepEqual([list.totalRecords, list.metrics.total], [1, 1]);
    const shipped = orderList(f.store, { status: '已发货' }, false);
    assert.ok(Array.isArray(shipped) && shipped.length === 0, '不带 withMetrics 直接返回数组');
    assert.throws(() => orderList(f.store, { start: '2026-12-01', end: '2026-01-01' }, false), /开始日期不能晚于结束日期/);
    const unassigned = productList(f.store, { withMetrics: '1', unassigned: '1' }, false);
    assert.ok(!Array.isArray(unassigned));
    assert.deepEqual(unassigned.rows.map((p) => p.id), [f.product.id], '未定客户的产品按 unassigned=1 筛出来');
    const assigned = manualWrite(
      f.store,
      { entity: 'products', action: 'update', id: f.product.id, input: { ...f.product, customerId: f.customer.id } },
      f.actor,
    );
    const products = productList(f.store, { withMetrics: '1', customerId: String(f.customer.id) }, false);
    assert.ok(!Array.isArray(products));
    assert.deepEqual(products.rows.map((p) => p.id), [assigned.id], '按所属客户筛产品');
    const customers = customerList(f.store, { q: '不存在的名字' }, false);
    assert.ok(Array.isArray(customers) && customers.length === 0);
    const range = { start: '2026-10-01', end: '2026-10-31' };
    const { current, archived } = periodOrders(f.store, range);
    assert.equal(buildDashboard(f.store, [...current, ...archived], range, undefined, { allOrders: current, workbench: false }).count, 1);
    // 手工保存：在一个保存点里办，办完写审计；版本不对整笔不落库
    const saved = manualWrite(f.store, { entity: 'customers', action: 'update', id: f.customer.id, input: { ...f.customer, notes: '直接调' } }, f.actor);
    assert.equal(saved.notes, '直接调');
    assert.ok(auditRows(f.store, { entity: 'customers', recordId: f.customer.id }).length);
    assert.throws(() => manualWrite(f.store, { entity: 'customers', action: 'update', id: f.customer.id, input: { ...f.customer, notes: '旧版本' } }, f.actor));
    assert.equal(salesWrites(f.store).customer(f.customer.id)?.notes, '直接调');
  } finally {
    f.store.close();
  }
});

test('客户搜索：名称、联系人、电话、地址、备注都能搜到，“名称 联系人”跨栏整句也能搜到，客户页接口和命令面板用同一份文字', () => {
  const f = businessFixture();
  try {
    const fields = { name: '虚构搜索客户', contact: '虚构联系人', phone: '0574-0000', address: '虚构路一号', notes: '虚构备注词' };
    const saved = manualWrite(f.store, { entity: 'customers', action: 'update', id: f.customer.id, input: { ...f.customer, ...fields } }, f.actor);
    // 客户没有的栏目（单号、规格等）不占位置，字段之间只隔一个空格
    for (const word of [...Object.values(fields), fields.name + ' ' + fields.contact]) {
      const found = customerList(f.store, { withMetrics: '1', q: word }, false);
      assert.ok(!Array.isArray(found));
      assert.deepEqual(found.rows.map((c) => c.id), [f.customer.id], word);
      assert.ok(salesSearch.operationalSearchText(saved).includes(word.toLowerCase()), word);
    }
  } finally {
    f.store.close();
  }
});

test('整张保存订单不改状态：带了不一样的状态拒绝并指到详情里的按钮；状态不变照常保存', () => {
  const base = businessBase(actor);
  try {
    const customer = base.customer({ name: '虚构状态客户' }),
      product = base.product({ name: '虚构状态纸箱' });
    const order = base.order(customer, [base.line(product, 100)], { orderDate: '2026-11-01', deliveryDate: '2026-11-30', status: '待确认' });
    assert.throws(
      () => assertOrderStatusKept(base.store, order.id, { ...order, status: '已取消' }),
      failsWith(409, /取消要写原因/),
    );
    assert.doesNotThrow(() => assertOrderStatusKept(base.store, order.id, { ...order, notes: '只改备注' }));
  } finally {
    base.store.close();
  }
});
