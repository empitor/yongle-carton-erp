// 几家前端插座都有的档案读法、采购单状态颜色（形状在 modules/operations/web/sockets/shared-catalog.ts）怎么验：
// 各插座的验收测试把自己的成员传进来，每家都按同一套断言跑一遍。替身 fetch，虚构数据。
import assert from 'node:assert/strict';
import type { operationsWebForFlow } from '../../web/index.js';
import { json, signedIn, stubBrowser } from '../../../../tests/support/browser-fixture.js';

// 共用成员的形状各家插座是同一份，这里经出口借有它的插座的类型取
type Shared = typeof operationsWebForFlow;

/** 发出去的请求（去掉读登录状态的）：方法、地址、正文 */
async function sent(run: () => Promise<unknown>, reply: unknown = []) {
  const browser = stubBrowser((url) => (url.endsWith('/api/auth/state') ? signedIn() : json(200, reply)));
  try {
    await run();
    return browser.calls
      .filter((c) => !c.url.endsWith('/api/auth/state'))
      .map((c) => [c.init?.method ?? 'GET', c.url, c.init?.body ? (JSON.parse(String(c.init.body)) as unknown) : undefined]);
  } finally {
    browser.restore();
  }
}

/** 档案清单：供应商、采购单、没到齐的采购单、库存品（全部、原材料、成品）各读各的地址 */
export async function checkCatalog(catalog: Shared['catalog']) {
  const calls = await sent(async () => {
    await catalog.suppliers({});
    await catalog.purchases({ archived: 'all' });
    await catalog.pendingPurchases({});
    await catalog.items({});
    await catalog.rawItems({});
    await catalog.finishedItems({ archived: 'all' });
  });
  assert.deepEqual(calls.map((c) => c[1]), [
    '/api/suppliers',
    '/api/purchases?archived=all',
    '/api/purchases?pending=1',
    '/api/warehouse/items',
    '/api/warehouse/items?kind=raw',
    '/api/warehouse/items?kind=finished&archived=all',
  ]);
}

/** 采购单状态的颜色 */
export function checkStatusTone(statusTone: Shared['statusTone']) {
  assert.equal(statusTone('已取消'), 'warning');
  assert.equal(statusTone('待到货'), 'info');
  assert.equal(statusTone('全部到货'), 'success');
}
