// 插座 salesPagesForApp 的验收测试（插座在 modules/sales/web/sockets/sales-pages-for-app.ts）：只经 modules/sales/web/pages.ts 拿插座值。
// 装配按需加载的订单、客户、产品页：登录了画页头（装配给的标题）和列表，没登录什么都不画。只渲染，不连服务，虚构账号。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { salesPagesForApp } from '../../web/pages.js';

type Props = ComponentProps<typeof salesPagesForApp.SalesPages>;
const props: Props = {
  page: 'orders',
  routeKey: 'orders',
  auth: { configured: true, csrf: 'csrf-test', actor: { id: 'u1', name: '虚构业务员', permissions: ['business:edit'] } },
  financeOnly: false,
  canCreate: true,
  title: '虚构订单页',
  trashEntity: 'orders',
  archiveChange: 0,
  showTrash: false,
  notify: () => {},
};

/** 列表筛选从地址读：没有浏览器，给一个只有 hash 的替身 */
function render(p: Props) {
  Object.defineProperty(globalThis, 'location', { value: { hash: '#orders' }, configurable: true });
  try {
    return renderToStaticMarkup(h(salesPagesForApp.SalesPages, p));
  } finally {
    Reflect.deleteProperty(globalThis, 'location');
  }
}

test('订单页：登录了画页头和新建按钮，列表在读；没登录什么都不画', () => {
  const html = render(props);
  assert.match(html, /虚构订单页/);
  assert.match(html, /新建订单/);
  assert.match(html, /正在连接本机数据库…/);
  assert.equal(render({ ...props, auth: { configured: true, csrf: '', actor: null } }), '');
});
