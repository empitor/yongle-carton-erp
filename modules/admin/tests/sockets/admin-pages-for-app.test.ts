// 插座 adminPagesForApp 的验收测试（插座在 modules/admin/web/sockets/admin-pages-for-app.ts）：只经 modules/admin/web/pages.ts 拿插座值。
// 装配按需加载的数据管理编辑窗：打开就是“数据管理”窗口。只渲染，不连服务，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import '../../../../shared/business-management/index.js';
import { adminPagesForApp } from '../../web/pages.js';

test('数据管理编辑窗：打开是数据管理窗口，先看给的那一类', () => {
  const html = renderToStaticMarkup(h(adminPagesForApp.DataManagementEditor, { close: () => {}, initialModule: 'customers' }));
  assert.match(html, /role="dialog"/);
  assert.match(html, /数据管理/);
});
