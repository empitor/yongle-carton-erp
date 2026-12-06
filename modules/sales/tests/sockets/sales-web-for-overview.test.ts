// 插座 salesWebForOverview 的验收测试（插座在 modules/sales/web/sockets/sales-web-for-overview.ts）：只经 modules/sales/web/index.ts 拿插座值。
// 业务总览用的订单件：地址里的筛选、待确认的订单、改状态、“下一步”开哪个窗口、状态颜色、唛头卡片。替身 fetch，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { z } from 'zod';
import { json, signedIn, stubBrowser } from '../../../../tests/support/browser-fixture.js';
import { salesWebForOverview } from '../../web/index.js';

test('地址里的订单筛选：认得的客户、日期带上，手改的乱值当没筛选', () => {
  const f = salesWebForOverview.readListFilters('#orders?customerId=12&range=custom&start=2026-01-01&end=2026-01-31');
  assert.deepEqual({ ...f }, { ...f, preset: 'custom', start: '2026-01-01', end: '2026-01-31', customerId: '12' });
  const loose = salesWebForOverview.readListFilters('#orders?customerId=abc');
  assert.equal(loose.customerId, '');
  assert.equal(loose.preset, 'all');
});

test('待确认的订单：按交期排的前几张，带条数', async () => {
  const browser = stubBrowser((url) =>
    url.endsWith('/api/auth/state') ? signedIn() : json(200, { rows: [], filteredRecords: 0, metrics: null }),
  );
  try {
    const result = await salesWebForOverview.loadPendingConfirm(5);
    assert.deepEqual(result.rows, []);
    const url = new URL(browser.calls.filter((c) => !c.url.endsWith('/api/auth/state'))[0].url, 'http://虚构');
    assert.equal(url.pathname, '/api/orders');
    assert.deepEqual(Object.fromEntries(url.searchParams), { withMetrics: '1', status: '待确认', page: '1', pageSize: '5', sort: 'due' });
  } finally {
    browser.restore();
  }
});

test('改订单状态：POST /api/orders/<编号>/<动作> 带读到时的版本号，取消带原因', async () => {
  const browser = stubBrowser((url) => (url.endsWith('/api/auth/state') ? signedIn() : json(200, { id: 4, status: '已取消' })));
  try {
    await salesWebForOverview.changeOrderStatus({ id: 4, version: 9 }, 'cancel', '虚构原因');
    const sent = browser.calls.find((c) => c.url.endsWith('/api/orders/4/cancel'));
    assert.ok(sent);
    assert.equal(sent.init?.method, 'POST');
    const body = z
      .object({ expectedVersion: z.number(), reason: z.string(), requestId: z.string() })
      .parse(JSON.parse(String(sent.init?.body)));
    assert.equal(body.expectedVersion, 9);
    assert.equal(body.reason, '虚构原因');
    assert.ok(body.requestId);
  } finally {
    browser.restore();
  }
});

test('订单“下一步”开哪个窗口：送货、排产、采购、完工各开各的，不认识的回 null', () => {
  assert.deepEqual(salesWebForOverview.orderStepDialog(3, { kind: 'delivery' }), { type: 'delivery', orderIds: [3] });
  assert.deepEqual(salesWebForOverview.orderStepDialog(3, { kind: 'purchase', params: { products: '5,0,6' } }), {
    type: 'purchase',
    orderId: 3,
    productIds: [5, 6],
  });
  assert.deepEqual(salesWebForOverview.orderStepDialog(3, { kind: 'complete', params: { task: '8' } }), {
    type: 'flow',
    mode: 'production',
    params: { task: '8' },
  });
  assert.equal(salesWebForOverview.orderStepDialog(3, { kind: 'confirm' }), null);
});

test('订单状态颜色和唛头卡片', () => {
  assert.equal(salesWebForOverview.statusTone('已取消'), 'warning');
  assert.equal(salesWebForOverview.statusTone('已发完'), 'success');
  const html = renderToStaticMarkup(h(salesWebForOverview.MarkCards, { marks: [{ id: 1, page: 1, title: '虚构正唛', fileName: '虚构.pdf' }] }));
  assert.match(html, /aria-label="查看唛头 虚构正唛"/);
  assert.doesNotMatch(html, /编辑说明/);
});
