// 插座 salesCatalogReads 的验收测试（插座在 modules/sales/web/sockets/sales-catalog-reads.ts）：只经 modules/sales/web/index.ts 拿插座值。
// 别的模块读订单、客户、产品：发哪个地址、带什么查询参数。替身 fetch，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { json, signedIn, stubBrowser } from '../../../../tests/support/browser-fixture.js';
import { salesCatalogReads } from '../../web/index.js';

const order = { id: 7, number: 'DD-虚构-7' };

test('档案清单：订单、没办完的订单、产品、客户各读各的地址，“连同已归档的”带 archived=all', async () => {
  const browser = stubBrowser((url) => (url.endsWith('/api/auth/state') ? signedIn() : json(200, [])));
  try {
    const { catalog } = salesCatalogReads;
    await catalog.orders({});
    await catalog.pendingOrders({ archived: 'all' });
    await catalog.products({});
    await catalog.customers({ archived: 'all' });
    assert.deepEqual(
      browser.calls.map((c) => c.url).filter((url) => !url.endsWith('/api/auth/state')),
      ['/api/orders', '/api/orders?view=pending&archived=all', '/api/products', '/api/customers?archived=all'],
    );
  } finally {
    browser.restore();
  }
});

test('读一张订单、按单号找这家客户的订单：只回列表里的行', async () => {
  const browser = stubBrowser((url) =>
    url.endsWith('/api/auth/state')
      ? signedIn()
      : url.includes('withMetrics')
        ? json(200, { rows: [order], metrics: null })
        : json(200, order),
  );
  try {
    assert.deepEqual(await salesCatalogReads.readOrder(7), order);
    assert.deepEqual(await salesCatalogReads.findOrders({ customerId: 3, q: '虚构', limit: 20 }), [order]);
    const [read, found] = browser.calls.filter((c) => !c.url.endsWith('/api/auth/state')).map((c) => new URL(c.url, 'http://虚构'));
    assert.equal(read.pathname, '/api/orders/7');
    assert.equal(found.pathname, '/api/orders');
    assert.deepEqual(Object.fromEntries(found.searchParams), {
      withMetrics: '1', customerId: '3', q: '虚构', page: '1', pageSize: '20', sort: 'recent',
    });
  } finally {
    browser.restore();
  }
});
