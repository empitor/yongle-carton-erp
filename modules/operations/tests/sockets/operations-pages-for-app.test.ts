// 插座 operationsPagesForApp 的验收测试（插座在 modules/operations/web/sockets/operations-pages-for-app.ts）：只经 modules/operations/web/pages.ts 拿插座值。
// 装配按需加载的采购库存页和发起采购窗：只渲染，不连服务，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { operationsPagesForApp } from '../../web/pages.js';

/** 页面进来时从地址读参数：没有浏览器，给一个只有 hash 的替身 */
function render(node: Parameters<typeof renderToStaticMarkup>[0], hash: string) {
  Object.defineProperty(globalThis, 'location', { value: { hash }, configurable: true });
  try {
    return renderToStaticMarkup(node);
  } finally {
    Reflect.deleteProperty(globalThis, 'location');
  }
}

test('采购库存页：供应商页画出供应商的页头', () => {
  const html = render(h(operationsPagesForApp.OperationsPage, { mode: 'suppliers' }), '#suppliers');
  assert.match(html, /<h1[^>]*>供应商<\/h1>/);
});

test('发起采购窗：一张订单时开窗口，先读订单和档案', () => {
  const html = render(h(operationsPagesForApp.PurchaseLaunch, { orderIds: [1], close: () => {} }), '#orders');
  assert.match(html, /role="dialog"/);
});
