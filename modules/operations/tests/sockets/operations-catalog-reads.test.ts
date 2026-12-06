// 插座 operationsCatalogReads 的验收测试（插座在 modules/operations/web/sockets/operations-catalog-reads.ts）：只经 modules/operations/web/index.ts 拿插座值。
// 别的模块读供应商、采购单、库存品：发哪个地址、带什么查询参数。替身 fetch，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { json, signedIn, stubBrowser } from '../../../../tests/support/browser-fixture.js';
import { operationsCatalogReads } from '../../web/index.js';

const purchase = { id: 9, number: 'CG-虚构-9' };
const sent = (calls: { url: string }[]) => calls.map((c) => c.url).filter((url) => !url.endsWith('/api/auth/state'));

test('档案清单：供应商、采购单、没到齐的采购单、库存品（全部、原材料、成品）各读各的地址', async () => {
  const browser = stubBrowser((url) => (url.endsWith('/api/auth/state') ? signedIn() : json(200, [])));
  try {
    const { catalog } = operationsCatalogReads;
    await catalog.suppliers({});
    await catalog.purchases({ archived: 'all' });
    await catalog.pendingPurchases({});
    await catalog.items({});
    await catalog.rawItems({});
    await catalog.finishedItems({ archived: 'all' });
    assert.deepEqual(sent(browser.calls), [
      '/api/suppliers',
      '/api/purchases?archived=all',
      '/api/purchases?pending=1',
      '/api/warehouse/items',
      '/api/warehouse/items?kind=raw',
      '/api/warehouse/items?kind=finished&archived=all',
    ]);
  } finally {
    browser.restore();
  }
});

test('读一张采购单、按单号找这家供应商的采购单：只回列表里的行', async () => {
  const browser = stubBrowser((url) =>
    url.endsWith('/api/auth/state')
      ? signedIn()
      : url.includes('withMetrics')
        ? json(200, { rows: [purchase], metrics: null })
        : json(200, purchase),
  );
  try {
    assert.deepEqual(await operationsCatalogReads.readPurchase(9), purchase);
    assert.deepEqual(await operationsCatalogReads.findPurchases({ supplierId: 2, number: 'CG', limit: 10 }), [purchase]);
    const [read, found] = sent(browser.calls).map((url) => new URL(url, 'http://虚构'));
    assert.equal(read.pathname, '/api/purchases/9');
    assert.equal(found.pathname, '/api/purchases');
    assert.deepEqual(Object.fromEntries(found.searchParams), {
      withMetrics: '1', supplierId: '2', number: 'CG', page: '1', pageSize: '10', sort: 'recent',
    });
  } finally {
    browser.restore();
  }
});
