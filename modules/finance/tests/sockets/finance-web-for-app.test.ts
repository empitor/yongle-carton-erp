// 插座 financeWebForApp 的验收测试（插座在 modules/finance/web/sockets/finance-web-for-app.ts）：只经 modules/finance/web/index.ts 拿插座值。
// 今日页的近期到期应收应付：按天数和条数读，回这一页的行。替身 fetch，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { json, signedIn, stubBrowser } from '../../../../tests/support/browser-fixture.js';
import { financeWebForApp } from '../../web/index.js';

test('近期到期：按天数、条数读，回这一页的行', async () => {
  const rows = [{ id: 1 }, { id: 2 }];
  const browser = stubBrowser((url) => (url.endsWith('/api/auth/state') ? signedIn() : json(200, { rows, total: 2 })));
  try {
    assert.deepEqual(await financeWebForApp.finance.dueSoon(7, 5), rows);
    const url = new URL(browser.calls.map((c) => c.url).find((u) => u.startsWith('/api/finance')) ?? '', 'http://虚构');
    assert.equal(url.pathname, '/api/finance/due-soon');
    assert.equal(url.searchParams.get('days'), '7');
    assert.equal(url.searchParams.get('pageSize'), '5');
  } finally {
    browser.restore();
  }
});
