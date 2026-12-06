// 插座 lifecycleWebForApp 的验收测试（插座在 modules/lifecycle/web/sockets/lifecycle-web-for-app.ts）：只经 modules/lifecycle/web/index.ts 拿插座值。
// 装配填进插槽 recordLifecycle 的档案批量归档恢复：发哪个地址、带什么，办完怎么说。替身 fetch，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { json, signedIn, stubBrowser } from '../../../../tests/support/browser-fixture.js';
import { lifecycleWebForApp } from '../../web/index.js';

test('档案批量归档：POST /api/<档案>/batch 带版本号逐条办，没办成的那条用名字说原因', async () => {
  const browser = stubBrowser((url) =>
    url.endsWith('/api/auth/state')
      ? signedIn()
      : json(200, { results: [{ id: 1, success: true }, { id: 2, success: false, message: '订单还没发完货，不能归档。' }] }),
  );
  try {
    const outcome = await lifecycleWebForApp.recordLifecycle({
      entity: 'orders',
      noun: { noun: '订单', unit: '张' },
      action: 'archive',
      rows: [{ id: 1, version: 3, number: 'DD-虚构-1' }, { id: 2, version: 5, number: 'DD-虚构-2' }],
    });
    const sent = browser.calls.find((c) => c.url.endsWith('/api/orders/batch'));
    assert.ok(sent, '发到 /api/orders/batch');
    assert.equal(sent.init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(sent.init?.body)), {
      action: 'archive',
      acknowledged: true,
      items: [{ id: 1, version: 3 }, { id: 2, version: 5 }],
    });
    assert.equal(outcome.problem, '已归档 1 张；1 张没能归档。DD-虚构-2：订单还没发完货，不能归档。');
    assert.equal(outcome.tone, 'warning');
    assert.deepEqual(outcome.failed.map((r) => r.id), [2]);
  } finally {
    browser.restore();
  }
});
