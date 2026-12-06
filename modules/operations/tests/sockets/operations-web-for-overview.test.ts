// 插座 operationsWebForOverview 的验收测试（插座在 modules/operations/web/sockets/operations-web-for-overview.ts）：只经 modules/operations/web/index.ts 拿插座值。
// 业务总览的采购单状态颜色、今日页的两个订货单按钮：静态渲染看画出了什么。虚构数据，不连服务。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { operationsWebForOverview as web } from '../../web/index.js';
import { checkStatusTone } from './shared-catalog-checks.js';

test('采购单状态颜色', () => {
  checkStatusTone(web.statusTone);
});

test('订货单两个按钮：默认的字和主次样式，点了才开窗口', () => {
  const receive = renderToStaticMarkup(h(web.BatchReceiveButton, { purchaseId: 3 }));
  assert.match(receive, /class="primary"[^>]*>登记到货</);
  const order = renderToStaticMarkup(h(web.OrderBatchButton, { purchaseIds: [3, 4], label: '虚构导出' }));
  assert.match(order, /class="secondary"[^>]*>虚构导出</);
  assert.doesNotMatch(receive + order, /role="dialog"/);
});