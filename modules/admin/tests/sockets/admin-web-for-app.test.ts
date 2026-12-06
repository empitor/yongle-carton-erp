// 插座 adminWebForApp 的验收测试（插座在 modules/admin/web/sockets/admin-web-for-app.ts）：只经 modules/admin/web/index.ts 拿插座值。
// “系统维护”窗、超级管理员模式横幅，和本机管理员复制识别文件的请求。渲染加替身 fetch，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { json, signedIn, stubBrowser } from '../../../../tests/support/browser-fixture.js';
import { adminWebForApp } from '../../web/index.js';

const noop = () => {};

test('系统维护窗：没开超级管理员模式时要输本人密码', () => {
  const html = renderToStaticMarkup(
    h(adminWebForApp.superModeViews.Panel, {
      session: { configured: true, csrf: 'csrf-test', actor: { id: 'u1', name: '虚构管理员', permissions: [] } },
      busy: false,
      setBusy: noop,
      changeMode: () => Promise.resolve(),
      close: noop,
    }),
  );
  assert.match(html, /系统维护/);
  assert.match(html, /未开启/);
  assert.match(html, /aria-label="本人密码"/);
});

test('超级管理员模式横幅：说开着和有效到什么时候', () => {
  const html = renderToStaticMarkup(h(adminWebForApp.superModeViews.Banner, { until: Date.UTC(2026, 11, 6, 4, 30) }));
  assert.match(html, /超级管理员模式已开启/);
  assert.match(html, /有效至/);
});

test('复制识别文件：发给数据管理的复制请求，带这份文件', async () => {
  const browser = stubBrowser((url) =>
    url.endsWith('/api/auth/state') ? signedIn() : json(200, { results: [{ id: 'w1', success: true, result: { id: 'w2' } }] }),
  );
  try {
    const done = await adminWebForApp.admin.forkWorkspace('w1');
    assert.deepEqual(done.results, [{ id: 'w1', success: true, result: { id: 'w2' } }]);
    const call = browser.calls.find((c) => c.url === '/api/management/workspaces');
    assert.equal(call?.init?.method, 'POST');
    const body = String(call?.init?.body);
    assert.match(body, /"action":"fork"/);
    assert.match(body, /"items":\[\{"id":"w1"\}\]/);
    assert.match(body, /"requestId":"[0-9a-f-]{36}"/);
  } finally {
    browser.restore();
  }
});
