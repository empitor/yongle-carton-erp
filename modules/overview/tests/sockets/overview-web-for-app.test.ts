// 插座 overviewWebForApp 的验收测试（插座在 modules/overview/web/sockets/overview-web-for-app.ts）：只经 modules/overview/web/index.ts 拿插座值。
// 哪类记录有关联单据、读订单和采购单的关联单据（对不上的报错）、按需下载算订单“下一步”的函数。替身 fetch，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { json, signedIn, stubBrowser } from '../../../../tests/support/browser-fixture.js';
import { overviewWebForApp } from '../../web/index.js';

test('哪类记录有关联单据：订单、采购单有，客户没有', () => {
  assert.equal(overviewWebForApp.related.supports('orders'), true);
  assert.equal(overviewWebForApp.related.supports('purchases'), true);
  assert.equal(overviewWebForApp.related.supports('customers'), false);
});

test('读关联单据：订单的带唛头；读回来的和这张单对不上时报错', async () => {
  const order = { marks: [], tasks: [], deliveries: [], productions: [], stocks: [] };
  // 不管问的是订单还是采购单都回订单的样子：问采购单时对不上
  const browser = stubBrowser((url) => (url.endsWith('/api/auth/state') ? signedIn() : json(200, order)));
  try {
    assert.deepEqual(await overviewWebForApp.related.read('orders', 5), order);
    assert.ok(browser.calls.some((c) => c.url === '/api/business/orders/5/related'));
    await assert.rejects(overviewWebForApp.related.read('purchases', 6), /对不上/);
  } finally {
    browser.restore();
  }
});

test('算订单“下一步”的函数：点了才下载；要生产、没关联采购单的订单先安排订料，再安排生产', async () => {
  const plan = await overviewWebForApp.related.loadOrderPlanner();
  const line = { id: 1, productId: 3, productName: '虚构箱', quantity: 10, remainingQuantity: 10, unit: '只' };
  const next = plan({ id: 9, status: '已确认', materialProgress: 'none', lines: [line] }, { tasks: [], stocks: [], deliveries: [], purchases: [] });
  assert.deepEqual(
    next.steps.map((s) => s.kind),
    ['purchase', 'schedule'],
  );
  assert.deepEqual(next.steps[0].params, { order: '9', products: '3' });
});
