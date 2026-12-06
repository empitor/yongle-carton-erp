// 插座 inboxPagesForApp 的验收测试（插座在 modules/inbox/web/sockets/inbox-pages-for-app.ts）：只经 modules/inbox/web/pages.ts 拿插座值。
// 装配按需加载的收件箱页。只渲染，不连服务，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { inboxPagesForApp } from '../../web/pages.js';

test('收件箱页：页头是收件箱', () => {
  Object.defineProperty(globalThis, 'location', { value: { hash: '#inbox' }, configurable: true });
  try {
    assert.match(renderToStaticMarkup(h(inboxPagesForApp.InboxPage)), /<h1>收件箱<\/h1>/);
  } finally {
    Reflect.deleteProperty(globalThis, 'location');
  }
});
