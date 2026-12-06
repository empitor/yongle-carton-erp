// 插座 operationsWebForFlow 的验收测试（插座在 modules/operations/web/sockets/operations-web-for-flow.ts）：只经 modules/operations/web/index.ts 拿插座值。
// 单据流转读档案、采购单、订货单，登记到货；采购单状态颜色、按产品找成品是纯函数。替身 fetch，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { json, signedIn, stubBrowser } from '../../../../tests/support/browser-fixture.js';
import { operationsWebForFlow as web } from '../../web/index.js';
import { checkCatalog, checkStatusTone } from './shared-catalog-checks.js';
import { checkOrderBatchReads } from './shared-order-batches-checks.js';

const purchase = { id: 9, number: 'CG-虚构-9' };
const sent = (calls: { url: string }[]) => calls.map((c) => c.url).filter((url) => !url.endsWith('/api/auth/state'));

test('档案清单：供应商、采购单、没到齐的采购单、库存品各读各的地址', async () => {
  await checkCatalog(web.catalog);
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
    assert.deepEqual(await web.readPurchase(9), purchase);
    assert.deepEqual(await web.findPurchases({ supplierId: 2, number: 'CG', limit: 10 }), [purchase]);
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

test('订货单：读待到货的、读一份、按订货单登记到货', async () => {
  await checkOrderBatchReads({ readOrderBatches: web.readOrderBatches, readOrderBatch: web.readOrderBatch, receiveOrderBatch: web.receiveOrderBatch });
});

test('登记到货用的订货单：按采购单取（没订过货的现排一份）', async () => {
  const browser = stubBrowser((url) => (url.endsWith('/api/auth/state') ? signedIn() : json(200, { id: 3, version: 2, rows: [] })));
  try {
    await web.batchForPurchase(5);
    const [call] = browser.calls.filter((c) => !c.url.endsWith('/api/auth/state'));
    assert.deepEqual([call.init?.method, call.url, JSON.parse(String(call.init?.body))], ['POST', '/api/order-batches/for-purchase/5', {}]);
  } finally {
    browser.restore();
  }
});

test('采购单状态颜色；库存品里只按产品取成品', () => {
  checkStatusTone(web.statusTone);
  const items = [
    { id: 1, kind: 'raw', productId: 5 },
    { id: 2, kind: 'finished', productId: 5 },
    { id: 3, kind: 'finished', productId: null },
  ];
  const byProduct = web.finishedStockByProduct(items);
  assert.equal(byProduct.get(5)?.id, 2);
  assert.equal(byProduct.size, 1);
});