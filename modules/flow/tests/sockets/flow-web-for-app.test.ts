// 插座 flowWebForApp 的验收测试（插座在 modules/flow/web/sockets/flow-web-for-app.ts）：只经 modules/flow/web/index.ts 拿插座值。
// 装配填进插槽的成品库存批次：发哪个地址，要不要连发完的一起列；导航上生产、仓库的几个视图各认哪个地址。替身 fetch，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { json, signedIn, stubBrowser } from '../../../../tests/support/browser-fixture.js';
import { flowWebForApp } from '../../web/index.js';

test('导航：生产、仓库的几个视图各认自己的地址', () => {
  const { productionViews, warehouseViews } = flowWebForApp.navigation;
  assert.ok(productionViews[0].active('#production') && !productionViews[0].active('#production?view=production'));
  assert.ok(productionViews[1].active('#production?view=production'));
  assert.ok(warehouseViews[0].active('#warehouse') && warehouseViews[1].active('#warehouse?arrivals=1'));
  assert.ok(warehouseViews[2].active('#warehouse?deliveries=1&kind=finished') && warehouseViews[3].active('#warehouse?flow=1'));
});

test('库存批次：默认只读没发完的，all 为真连发完的一起读', async () => {
  const browser = stubBrowser((url) => (url.endsWith('/api/auth/state') ? signedIn() : json(200, { open: [], depleted: [] })));
  try {
    await flowWebForApp.stockBatchFacts.read(5, false);
    await flowWebForApp.stockBatchFacts.read(5, true);
    assert.deepEqual(
      browser.calls.map((c) => c.url).filter((u) => !u.endsWith('/api/auth/state')),
      ['/api/flow/stock-batches/5', '/api/flow/stock-batches/5?depleted=all'],
    );
  } finally {
    browser.restore();
  }
});
