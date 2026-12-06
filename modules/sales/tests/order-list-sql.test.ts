// 订单列表在库里圈编号（modules/sales/server/order-list.ts）和“整类组装再按 orderMatches 筛、再切页”的老算法回答完全一样：
// 同一批虚构订单（各状态、部分发货、逾期、已归档、历史、全角和希腊字母的名称、多行明细），逐个条件、排法、页码比对 JSON 原文。内存库。
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { pageRows } from '../../core/server/index.js';
import { monthsBefore, today } from '../../core/shared/index.js';
import { orderList } from '../server/record-lists.js';
import { orderMatches } from '../server/order-filter.js';
import { sales, setDerivedOrderStatus } from '../server/records.js';
import { trackOrders } from '../server/tracked-orders.js';
import { statuses } from '../shared/domain.js';
import { displayOrderStatuses, orderMetrics, orderQuerySchema } from '../shared/index.js';
import { damageOrderCost } from './sales-support-fixture.js';
import { businessBase } from '../../../tests/support/business-base-fixture.js';
import { fixtureOwner } from '../../../tests/support/flow-fixture.js';

/** 今天往前（负数）或往后数几天：数据跟着今天走，历史、逾期、日期起止每天都量得到 */
function day(offset: number) {
  const d = new Date(today() + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

type Query = Record<string, string>;

/** 几十张订单：三家客户（含全角、希腊字母）、各状态、部分发货和发完的、逾期、归档的 */
function seed() {
  const actor = fixtureOwner(),
    base = businessBase(actor),
    { store, flow } = base;
  const customers = ['虚构客户甲', 'ＡＢＣ包装', 'ΣΊΣΥΦΟΣ纸品'].map((name) => base.customer({ name }));
  const products = customers.flatMap((c, i) =>
    // 开尔文符号 K 转小写是 ASCII 的 k
    ['虚构外箱', 'Box ＭＩＸ', '\u212Aelvin盒', '内盒Σ'].map((name) => {
      const product = base.product({ name: name + i, customerId: c.id });
      return { product, customer: c, stock: base.finished(product, { name: name + i + '成品' }, { quantity: '100000', date: day(-300) }) };
    }),
  );
  const orders = Array.from({ length: 45 }, (_, i) => {
    const own = products.filter((p) => p.customer.id === customers[i % 3].id);
    const lines = own.slice(0, 1 + (i % 3)).map((p, k) => base.line(p.product, 100 + k * 50));
    const ordered = 3 - ((i * 37) % 200);
    return base.order(customers[i % 3], lines, { orderDate: day(ordered), deliveryDate: day(ordered + ((i * 13) % 40)) });
  });
  const ship = (orderIndex: number, lineIndex: number, quantity: string) => {
    const order = orders[orderIndex], line = order.lines[lineIndex];
    const stock = products.find((p) => p.product.id === line.productId)?.stock;
    assert.ok(stock, '测试数据：明细的产品有成品库存');
    const doc = flow.save(
      'delivery',
      { date: today(), plannedDate: today(), customerId: order.customerId, lines: [{ orderId: order.id, orderLineId: line.id, stockId: stock.id, quantity }] },
      actor,
    );
    base.check(doc);
  };
  // 只发了一部分的（各种状态都摆一张，下面再改状态）、整单发完的、多行里一行发完的
  for (const i of [1, 2, 3, 4, 5, 6, 7]) ship(i, 0, '30');
  ship(21, 0, '100');
  ship(22, 0, '100');
  orders.forEach((o, i) => {
    if (i !== 21 && i !== 22) setDerivedOrderStatus(store, o.id, statuses[i % statuses.length]);
  });
  for (const i of [5, 11, 13, 30]) store.markArchived('orders', orders[i].id, actor.id);
  // 正好卡在线上的：今天交货、还没送完的（不算逾期），正好两个月前下单、已发货的（不进历史）
  const edge = (orderDate: string, deliveryDate: string, status: string) => {
    const o = base.order(customers[0], [base.line(products[0].product, 10)], { orderDate, deliveryDate });
    setDerivedOrderStatus(store, o.id, status);
  };
  edge(day(-5), today(), '生产中');
  edge(monthsBefore(today(), 2), monthsBefore(today(), 2), '已发货');
  return { store, customers, products, orders };
}

/** 几条比对用同一份库（只读）；比的时候记次数和有结果的次数，防止全是空的比对 */
let data: ReturnType<typeof seed>;
const counted = { compared: 0, nonEmpty: 0 };
const scopes = new Map<string, ReturnType<typeof scopedOrders>>();
before(() => {
  data = seed();
});
after(() => data.store.close());

function scopedOrders(includeArchived: boolean, archived: string | undefined) {
  const { store } = data, archivedIds = store.archivedIds('orders');
  return trackOrders(store, sales(store).orders(includeArchived))
    .filter((x) => archived !== '1' || archivedIds.has(x.id))
    .map((row) => ({ ...row, archived: archivedIds.has(row.id) }));
}
/** 改之前的 orderList：整类读出、补进度、按 orderMatches 筛，再按 pageRows 切页（整类读出的那份按范围存着重用） */
function reference(query: Query, includeArchived: boolean) {
  const f = orderQuerySchema.parse(query);
  const key = `${includeArchived}/${f.archived}`;
  const scoped = scopes.get(key) ?? scopedOrders(includeArchived, f.archived);
  scopes.set(key, scoped);
  const filter = { ...f, retainPending: f.retainPending === '1' };
  const rows = scoped.filter((o) => orderMatches(o, filter));
  return query.withMetrics === '1'
    ? { ...pageRows(rows, query, (row) => row.deliveryDate), totalRecords: scoped.length, metrics: orderMetrics(rows) }
    : rows;
}
function same(query: Query, includeArchived = false) {
  const expected = JSON.stringify(reference(query, includeArchived));
  assert.equal(JSON.stringify(orderList(data.store, query, includeArchived)), expected, JSON.stringify({ query, includeArchived }));
  counted.compared++;
  if (!expected.startsWith('[]') && !expected.startsWith('{"rows":[]')) counted.nonEmpty++;
}
const firstPage = { withMetrics: '1', page: '1', pageSize: '5', sort: 'due' };

test('订单列表比对老算法：各范围、各显示状态、不带、只看、连同已归档的，带不带统计', () => {
  const scopesToTry: [Query, boolean][] = [[{}, false], [{ archived: '1' }, true], [{ archived: 'all' }, true]];
  for (const view of [undefined, 'current', 'pending', 'history'])
    for (const status of [undefined, ...displayOrderStatuses]) {
      const viewed: Query = { ...(view ? { view } : {}), ...(status ? { status } : {}) };
      for (const [scope, includeArchived] of scopesToTry) {
        same({ ...viewed, ...scope }, includeArchived);
        same({ ...viewed, ...scope, ...firstPage }, includeArchived);
      }
    }
});

test('订单列表比对老算法：关键字（全角、希腊字母、跨栏、跨明细）、客户、产品、下单日期起止和留着没办完的', () => {
  const { customers, products, orders } = data,
    multiLine = orders[2];
  const filters: Query[] = [
    { q: 'ａｂｃ' },
    { q: 'σίσυφος' },
    { q: 'box ｍｉｘ' },
    { q: `${multiLine.lines[0].productName} ${multiLine.lines[1].productName}` },
    { q: `${orders[3].number} ${orders[3].customerName}` },
    { q: '%' },
    { q: 'zx-' },
    { q: 'BOX' },
    { q: 'ｍｉｘ' },
    { q: 'kelvin' },
    { q: 'ς纸' },
    { customerId: String(customers[1].id) },
    { productId: String(products[0].product.id) },
    { start: day(-60), end: day(0) },
    { start: day(-30), retainPending: '1' },
    { start: day(-90), end: day(-10), retainPending: '1', q: '虚构' },
    // 起止正好落在某张订单的下单日期上（这张已发货，留着没办完的也留不住它）
    { start: orders[1].orderDate, end: orders[1].orderDate },
    { start: orders[4].orderDate, retainPending: '1' },
  ];
  for (const view of [undefined, 'current', 'pending'])
    for (const status of [undefined, '部分发货', '已发货'])
      for (const filter of filters) same({ ...filter, ...(view ? { view } : {}), ...(status ? { status } : {}), ...firstPage });
});

test('订单列表比对老算法：排法、页码、每页条数、不给页码、页码超出落到最后一页', () => {
  const pagings: Query[] = [
    { withMetrics: '1' },
    { withMetrics: '1', sort: 'due' },
    ...['recent', 'oldest', 'name', 'due', undefined].flatMap((sort) =>
      [['1', '4'], ['3', '4'], ['99', '4'], ['1', '50'], ['2', '1']].map(([page, pageSize]) => ({
        withMetrics: '1', page, pageSize, ...(sort ? { sort } : {}),
      })),
    ),
  ];
  for (const paging of pagings) {
    const filters: Query[] = [{}, { view: 'pending' }, { view: 'history' }, { status: '部分发货' }, { status: '生产中' }, { q: '虚构' }];
    for (const filter of filters) same({ ...filter, ...paging });
    same({ ...paging, archived: 'all' }, true);
  }
});

test('关键字找法的前提：码位 0x20000 起的字没有大小写（order-keyword.ts 的 CASED_LIMIT），SQLite 的 lower 只转 A～Z', () => {
  const changed: number[] = [];
  for (let code = 0x20000; code <= 0x10ffff; code++) {
    const c = String.fromCodePoint(code);
    if (c.toLowerCase() !== c || ('A' + c).toLowerCase() !== 'a' + c) changed.push(code);
  }
  assert.deepEqual(changed, []);
  const lowered = data.store.db.prepare("SELECT lower('AZaz09ÀＡΣ\u212A') AS v").get();
  assert.deepEqual({ ...lowered }, { v: 'azaz09ÀＡΣ\u212A' });
});

test('比对的数据覆盖到了：部分发货（还在送的、已结束的）、逾期、历史，比对大多有结果', () => {
  const all = scopedOrders(true, undefined);
  assert.ok(all.some((o) => o.shippingProgress === '部分发货' && o.status === '生产中'), '有显示成部分发货的');
  assert.ok(all.some((o) => o.shippingProgress === '部分发货' && o.status === '已发货'), '有部分发货但已发货的');
  const partly = orderList(data.store, { withMetrics: '1', status: '部分发货' }, false);
  assert.ok(!Array.isArray(partly) && partly.metrics.total > 0);
  const current = orderList(data.store, { withMetrics: '1' }, false);
  assert.ok(!Array.isArray(current) && current.metrics.overdue > 0 && current.metrics.pending > current.metrics.overdue, '有逾期的');
  const history = orderList(data.store, { view: 'history' }, false);
  assert.ok(Array.isArray(history) && history.length > 0, '有进历史的');
  assert.ok(counted.compared > 400 && counted.nonEmpty > counted.compared / 2, `比了 ${counted.compared} 次，${counted.nonEmpty} 次有结果`);
});

test('订单列表只组装要回的那一页：别的订单坏了不影响这一页，统计照样按全部算', () => {
  const { store, orders } = seed();
  try {
    const first = orderList(store, { withMetrics: '1', page: '1', pageSize: '5', sort: 'recent' }, false);
    assert.ok(!Array.isArray(first));
    const shown = new Set(first.rows.map((o) => o.id));
    const other = orders.find((o) => !shown.has(o.id) && !store.archived('orders', o.id));
    assert.ok(other, '测试数据：有不在第一页的订单');
    damageOrderCost(store, other.id);
    const again = orderList(store, { withMetrics: '1', page: '1', pageSize: '5', sort: 'recent' }, false);
    assert.deepEqual(again, first);
    assert.throws(() => orderList(store, { withMetrics: '1', page: '1', pageSize: '5', sort: 'recent', q: other.number }, false), /库里有数据/);
  } finally {
    store.close();
  }
});
