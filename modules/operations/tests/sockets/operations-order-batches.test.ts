// 插座 operationsOrderBatches 的验收测试（插座在 modules/operations/web/sockets/operations-order-batches.ts）：只经 modules/operations/web/index.ts 拿插座值。
// 订货单的读写：发哪个地址、什么方法、带什么正文；存完换新版本号。替身 fetch，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { json, signedIn, stubBrowser } from '../../../../tests/support/browser-fixture.js';
import { operationsOrderBatches } from '../../web/index.js';

const parsed = (body: unknown): unknown => JSON.parse(String(body));

test('订货单读写：地址、方法和正文', async () => {
  const browser = stubBrowser((url) => (url.endsWith('/api/auth/state') ? signedIn() : json(200, { id: 3, version: 2, rows: [] })));
  try {
    await operationsOrderBatches.readOrderBatches();
    await operationsOrderBatches.readOrderBatch(3);
    await operationsOrderBatches.batchForPurchase(5);
    await operationsOrderBatches.draftOrderBatch([5, 6]);
    await operationsOrderBatches.scheduleOrderBatch({ id: 3, version: 1 }, [{ rowKey: 'r1', quantity: '10', dueDate: '2026-12-31' }]);
    const received = { requestId: 'req-虚构', date: '2026-12-01', rows: [{ key: 'r1', quantity: '10' }] };
    await operationsOrderBatches.receiveOrderBatch({ id: 3 }, received);
    const shown = browser.calls
      .filter((c) => !c.url.endsWith('/api/auth/state'))
      .map((c) => [c.init?.method ?? 'GET', c.url, c.init?.body ? parsed(c.init.body) : undefined]);
    assert.deepEqual(shown.slice(0, 4), [
      ['GET', '/api/order-batches', undefined],
      ['GET', '/api/order-batches/3', undefined],
      ['POST', '/api/order-batches/for-purchase/5', {}],
      ['POST', '/api/order-batches/draft', { purchaseIds: [5, 6] }],
    ]);
    assert.deepEqual(shown[4], [
      'PUT',
      '/api/order-batches/3/schedule',
      { expectedVersion: 1, schedule: [{ rowKey: 'r1', quantity: '10', dueDate: '2026-12-31' }] },
    ]);
    assert.deepEqual(shown[5], ['POST', '/api/order-batches/3/receive', received]);
  } finally {
    browser.restore();
  }
});

test('存完到货安排：窗口里的批次换成服务端回的新版本，没回就照旧', () => {
  const batch = { id: 3, number: 'DH-虚构-3', version: 4 };
  assert.deepEqual(operationsOrderBatches.batchAfterSave(batch, { version: 5 }), { ...batch, version: 5 });
  assert.deepEqual(operationsOrderBatches.batchAfterSave(batch, null), batch);
});
