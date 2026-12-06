// 插座 accountsPagesForApp 的验收测试（插座在 modules/accounts/web/sockets/accounts-pages-for-app.ts）：只经 modules/accounts/web/pages.ts 拿插座值。
// 装配按需加载的账号管理页：页头和账号列表。只渲染，不连服务，虚构账号。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { accountsPagesForApp } from '../../web/pages.js';

test('账号管理页：页头是账号管理，下面是账号列表', () => {
  const html = renderToStaticMarkup(h(accountsPagesForApp.AccountManagement, { selfId: 'u1', isAdmin: true, pending: 0 }));
  assert.match(html, /账号管理/);
  assert.match(html, /aria-label="账号列表，可左右滚动"/);
  assert.match(html, /<th>用户名<\/th>/);
});
