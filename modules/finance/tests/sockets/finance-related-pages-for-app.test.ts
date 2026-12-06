// 插座 financeRelatedPagesForApp 的验收测试（插座在 modules/finance/web/sockets/finance-related-pages-for-app.ts）：只经 modules/finance/web/related-pages.ts 拿插座值。
// 订单、送货、到货详情里的财务段：没有财务查看权限的账号什么都不显示。只渲染，不连服务。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { financeRelatedPagesForApp } from '../../web/related-pages.js';

test('详情里的财务段：没登录、没有财务查看权限时不显示', () => {
  assert.equal(renderToStaticMarkup(h(financeRelatedPagesForApp.FinanceRelated, { kind: 'orders', id: 1 })), '');
});
