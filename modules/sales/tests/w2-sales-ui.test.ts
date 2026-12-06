// 客户产品订单前端界面与路由参数逻辑（OrderEditor、useOrderEditor、order-step、order-draft、record-filters、RecordEditors、KindRecords、PartyProductDetails）。
import '../../../shared/business-pages/index.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { pageHref, pageParams, today } from '../../core/shared/index.js';
import { productSchema, trackedOrderViewSchema } from '../shared/index.js';
import KindRecords from '../web/KindRecords.js';
import OrderEditor from '../web/OrderEditor.js';
import { archivedRoute } from '../web/useListFilters.js';
import { CustomerDetail } from '../web/PartyProductDetails.js';
import { orderCreatePreset, waitsForProducts } from '../web/RecordEditors.js';
import { blankLine, initialLines, orderPayload, orderTotals } from '../web/order-draft.js';
import { orderStepDialog } from '../web/order-step.js';
import { readListFilters, recordListQueries } from '../web/record-filters.js';
import { submitOrder } from '../web/useOrderEditor.js';

test('客户列表行上只有查看、没有删除，详情显示全部字段', () => {
  const row = { id: 1, name: '虚构客户', contact: '联系人', phone: '123', address: '地址', notes: '备注', sites: [], version: 1, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z' };
  const html = renderToStaticMarkup(
    h(KindRecords, { kind: 'customers', lists: { orders: [], customerRows: [{ ...row, archived: false }], productRows: [] }, archived: false, edit: () => {}, changed: () => {} }),
  );
  assert.match(html, /查看/);
  assert.doesNotMatch(html, /删除/);
  const detail = renderToStaticMarkup(h(CustomerDetail, { row }));
  assert.match(detail, /虚构客户/);
  assert.match(detail, /联系人/);
});

test('新建订单的交货日期留空要自己填（不猜日期），下单日期默认今天', () => {
  const html = renderToStaticMarkup(
    h(OrderEditor, { customers: [], products: [], close: () => {}, saved: () => {} }),
  );
  const [orderDate = '', deliveryDate = ''] = html.match(/<input[^>]*type="date"[^>]*>/g) || [];
  assert.match(orderDate, new RegExp('value="' + today() + '"'), '下单日期是今天');
  assert.match(deliveryDate, /value=""/, '交货日期空着');
  assert.match(deliveryDate, /required/);
});

test('订单编辑窗“保存并确认”：保存成了、确认没成，再点一次用保存后的版本号，不被自己刚才那次保存拦住', async () => {
  const sent: (number | undefined)[] = [];
  let version = 3,
    confirmFails = true;
  // 替身：保存按版本号核对（和服务端一样），确认第一次失败
  const api = {
    save: async (_id: number | undefined, form: { version?: number }) => {
      sent.push(form.version);
      if (form.version !== version) throw new Error('记录版本已改变，请刷新。');
      version += 1;
      return { version };
    },
    confirm: async (record: { version: number }) => {
      if (confirmFails) throw new Error('网络断了');
      return { version: record.version + 1 };
    },
  };
  const own = {};
  const form: { version?: number } = { version: 3 };
  await assert.rejects(submitOrder({ id: 7, form, requestId: 'r', confirm: true, own }, api), /网络断了/);
  confirmFails = false;
  const done = await submitOrder({ id: 7, form, requestId: 'r', confirm: true, own }, api);
  assert.deepEqual(sent, [3, 4], '第二次带保存后的版本号 4，不是打开时的 3');
  assert.equal(done.version, 6, '第二次保存成 5，确认后 6');
  // 别人在这之后又改过：照样被版本号拦下
  version = 9;
  await assert.rejects(submitOrder({ id: 7, form, requestId: 'r', confirm: false, own }, api), /版本已改变/);
});

test('订单编辑窗：有一项单价超上限算不出金额时，合计显示“—”并说明是哪一项，不显示 0.00', () => {
  const line = { productId: 1, productName: '虚构外箱', unit: '只', specification: '', notes: '', shippedQuantity: 0, shippingStatus: '未发货' };
  // 读出来的订单视图要的其余几项（编号、客户名、合计、时间）照样填上，编辑窗按明细自己算合计
  const value = trackedOrderViewSchema.parse({
    id: 1,
    number: 'SO-虚构-1',
    version: 1,
    customerId: 1,
    customerName: '虚构客户',
    orderDate: '2026-11-01',
    deliveryDate: '2026-11-20',
    status: '待确认',
    shippingProgress: '未发货',
    shippingSummary: { progress: '未发货', completedLines: 0, totalLines: 2 },
    materialProgress: 'none',
    notes: '',
    costs: null,
    totalCents: 0,
    costCents: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    lines: [
      { ...line, id: 11, quantity: 100, remainingQuantity: 100, unitPriceExact: '1.5', unitPriceCents: 150 },
      { ...line, id: 12, quantity: 10, remainingQuantity: 10, unitPriceExact: '2000000', unitPriceCents: 200000000 },
    ],
  });
  const html = renderToStaticMarkup(h(OrderEditor, { customers: [], products: [], close: () => {}, saved: () => {}, value }));
  const total = html.split('class="sales-order-total"')[1] || '';
  assert.match(total, /第 2 项金额算不出来/);
  assert.match(total, /<strong>—<\/strong>/);
  assert.doesNotMatch(total, /¥0\.00/);
});

test('订单下一步对应的窗口、订单编辑窗的合计和提交内容：纯计算直接调用', () => {
  // 今日页和订单详情的“下一步”打开同一个窗口
  assert.deepEqual(orderStepDialog(1, { kind: 'schedule' }), { type: 'task', orderIds: [1] });
  assert.deepEqual(orderStepDialog(1, { kind: 'delivery' }), { type: 'delivery', orderIds: [1] });
  assert.deepEqual(orderStepDialog(1, { kind: 'purchase', params: { order: '1', products: '3,4' } }), { type: 'purchase', orderId: 1, productIds: [3, 4] });
  assert.equal(orderStepDialog(1, { kind: 'confirm' }), null);

  // 订单编辑窗：从产品新建带出参考单价；单价没填的那行不算合计；提交带上分和精确单价
  let n = 0;
  const key = () => 'line-' + n++;
  const box = { ...productSchema.parse({ name: '虚构箱', priceCents: 150 }), id: 2, version: 1, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z' };
  const lines = initialLines(undefined, { productIds: [2] }, [box], key);
  assert.equal(lines[0].price, '1.50');
  const filled = [{ ...lines[0], quantity: '10' }, { ...blankLine(key()), quantity: '5' }];
  const costs = { material: '1', processing: '', waste: '', other: '', basis: '' };
  assert.deepEqual(orderTotals(filled, costs).uncounted, [2]);
  assert.equal(orderTotals([filled[0]], { ...costs, material: '0' }).total, 1500);
  const extras = { externalPurchaseOrder: '', supplierName: '', currency: 'CNY' as const, taxRate: '0', taxMode: '', terms: '', roundingPolicy: 'exact-cents' as const };
  const payload = orderPayload({ extras, customerId: '3', orderDate: '2026-11-13', deliveryDate: '2026-11-20', status: '待确认', notes: '', lines: [filled[0]], costed: false, costs });
  assert.equal(payload.customerId, 3);
  assert.equal(payload.lines[0].unitPriceCents, 150);
  assert.equal(payload.lines[0].unitPriceExact, '1.50');
  assert.equal(payload.taxRate, 0);
  assert.equal(payload.lines[0].taxRate, null);
  assert.equal(payload.costs, null);
});

test('订单、客户、产品列表的条件：从地址读筛选、拼读列表的参数（直接调用）', () => {
  const f = readListFilters('#orders?status=' + encodeURIComponent('已确认') + '&customerId=7&range=custom&start=2026-11-01&end=2026-11-30');
  assert.deepEqual(f, { view: 'pending', preset: 'custom', start: '2026-11-01', end: '2026-11-30', status: '已确认', customerId: '7' });
  assert.equal(readListFilters('#orders?status=abc&customerId=x').status, '');
  assert.equal(readListFilters('#orders?customerId=x&range=bogus').customerId, '', '不认识的客户编号当作没筛选');
  // 自定义日期两头都写坏：当作没有日期筛选（筛选按钮上不计数）；只坏一头的照另一头筛
  assert.deepEqual(
    (({ preset, start, end }) => ({ preset, start, end }))(readListFilters('#orders?range=custom&start=bad&end=2026-13-45')),
    { preset: 'all', start: '', end: '' },
  );
  assert.equal(readListFilters('#orders?range=custom&start=bad&end=2026-11-30').preset, 'custom');
  assert.equal(readListFilters('#orders?range=custom&start=bad&end=2026-11-30').start, '');
  assert.equal(archivedRoute('#customers?scope=archived'), true);
  assert.ok(archivedRoute('#products?archived=1') && archivedRoute('#orders?scope=archived') && !archivedRoute('#orders'));
  const base = {
    page: 'orders', search: '虚构', customerId: '7', status: '已确认', start: '2026-11-01', end: '2026-11-30',
    orderView: 'pending' as const, archivedView: false, allRecordsView: false, productAttention: false,
    superMode: false, orderPage: 2, orderSort: 'due' as const, pageSize: 50,
  };
  const q = recordListQueries(base);
  assert.equal(q.orders.view, 'pending');
  assert.equal(q.orders.page, 2);
  assert.equal(q.orders.q, '虚构');
  assert.equal(q.customers.archived, undefined);
  // 归档页只读已归档的，不带筛选
  const trash = recordListQueries({ ...base, page: 'trash' });
  assert.equal(trash.orders.archived, '1');
  assert.equal(trash.orders.customerId, undefined);
  assert.equal(trash.products.archived, '1');
  // 超级管理员勾了“全部记录”：连同已归档的
  assert.equal(recordListQueries({ ...base, superMode: true, allRecordsView: true }).orders.archived, 'all');
});

test('带着 scope=all 和状态参数的订单页地址落到“全部”视图；只带 range=all 时看待处理', () => {
  const range = { range: 'custom' as const, start: '2026-11-01', end: '2026-11-30' };
  const allOrders = pageHref('orders', { ...range, scope: 'all' });
  const shipped = pageHref('orders', { ...range, scope: 'all', status: '已发货' });
  const cancelled = pageHref('orders', { ...range, scope: 'all', status: '已取消' });
  for (const href of [allOrders, shipped, cancelled]) {
    const f = readListFilters(href);
    assert.equal(f.view, 'current', href);
    assert.deepEqual([f.preset, f.start, f.end], ['custom', '2026-11-01', '2026-11-30'], href);
  }
  assert.equal(readListFilters(shipped).status, '已发货');
  assert.equal(readListFilters('#orders?range=all').view, 'pending');
});

test('带着产品新建订单：产品列表还没读到时先不开窗，读到了再开（产品行在开窗那一刻定下）', () => {
  const editor = { kind: 'orders' as const, preset: { customerId: 2, productIds: [1, 2] } };
  assert.equal(waitsForProducts(editor, false, true), true, '整页刷新：产品还在读');
  assert.equal(waitsForProducts(editor, false, false), false, '读完了就是没有产品，照样开窗');
  assert.equal(waitsForProducts(editor, true, true), false, '读到过产品，重读时不再等');
  assert.equal(waitsForProducts({ kind: 'orders', preset: { customerId: 2 } }, false, true), false, '没带产品不用等');
});

test('新建订单预填的客户编号和 pageParams 一致：3.0 当作没给', () => {
  const hash = '#orders?create=1&customer=3.0';
  assert.equal(pageParams('orders', hash).customer, undefined);
  assert.deepEqual(orderCreatePreset(hash), { customerId: undefined, productIds: [] });
  assert.deepEqual(orderCreatePreset('#orders?create=1&customer=3&products=1,2&n=9'), { customerId: 3, productIds: [1, 2] });
  assert.equal(orderCreatePreset('#orders?customer=3'), null, '不带 create=1 不打开新建订单');
});

test('订单与客户列表页按地址读筛选参数：合法值照旧，写坏的客户编号当作没筛选', () => {
  assert.equal(readListFilters('#orders?customerId=7').customerId, '7');
  assert.equal(readListFilters('#orders?customerId=3.0').customerId, '');
  assert.equal(readListFilters('#orders?customerId=9999999999').customerId, '9999999999');
  assert.equal(readListFilters('#orders?customerId=12345678901').customerId, '', '客户编号最多认十位，和以前一样');
  assert.equal(readListFilters('#products?customerId=5&unassigned=1').customerId, 'none');
  assert.equal(readListFilters('#orders?scope=all').view, 'current');
  assert.equal(readListFilters('#customers').preset, '2', '客户、产品默认最近两个月');
  assert.equal(readListFilters('#orders?range=bogus').preset, 'all');
});
