// 几家前端插座都有的订货单请求（形状在 modules/operations/web/sockets/shared-order-batches.ts）怎么验：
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

/** 订货单：读待到货的、读一份、按订货单登记到货（地址、方法、正文） */
export async function checkOrderBatchReads(reads: Pick<Shared, 'readOrderBatches' | 'readOrderBatch' | 'receiveOrderBatch'>) {
  const received = { requestId: 'req-虚构', date: '2026-12-01', rows: [{ key: 'r1', quantity: '10' }] };
  const calls = await sent(async () => {
    await reads.readOrderBatches();
    await reads.readOrderBatch(3);
    await reads.receiveOrderBatch({ id: 3 }, received);
  }, { id: 3, version: 2, rows: [] });
  assert.deepEqual(calls, [
    ['GET', '/api/order-batches', undefined],
    ['GET', '/api/order-batches/3', undefined],
    ['POST', '/api/order-batches/3/receive', received],
  ]);
}
