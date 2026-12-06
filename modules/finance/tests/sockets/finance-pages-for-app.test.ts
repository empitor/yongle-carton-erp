// 插座 financePagesForApp 的验收测试（插座在 modules/finance/web/sockets/finance-pages-for-app.ts）：只经 modules/finance/web/pages.ts 拿插座值。
// 装配按需加载的财务各页：按地址上的哪一页画，上面是财务各页的页签。只渲染，不连服务，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { financePagesForApp } from '../../web/pages.js';

test('财务各页：财务概览页带财务各页的页签', () => {
  // 财务页从地址读参数、在本标签页记住选的会计期间：没有浏览器，给只有 hash 的地址和空的会话存储
  Object.defineProperty(globalThis, 'location', { value: { hash: '#finance' }, configurable: true });
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    configurable: true,
  });
  try {
    const html = renderToStaticMarkup(h(financePagesForApp.FinancePages, { page: 'finance' }));
    assert.match(html, /财务概览/);
    assert.match(html, /应收应付/);
  } finally {
    Reflect.deleteProperty(globalThis, 'location');
    Reflect.deleteProperty(globalThis, 'sessionStorage');
  }
});
