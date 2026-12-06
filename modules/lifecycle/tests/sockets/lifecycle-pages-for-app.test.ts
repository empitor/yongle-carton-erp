// 插座 lifecyclePagesForApp 的验收测试（插座在 modules/lifecycle/web/sockets/lifecycle-pages-for-app.ts）：只经 modules/lifecycle/web/pages.ts 拿插座值。
// 归档页顶上选看哪一类、删除窗打开时先查会一起处理的记录。只渲染，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import '../../../../shared/business-management/index.js';
import { lifecyclePagesForApp } from '../../web/pages.js';

const noop = () => {};

test('归档页：下拉选看哪一类已归档记录，选中的是传进来的那一类', () => {
  const html = renderToStaticMarkup(
    h(lifecyclePagesForApp.TrashPage, { selection: { entity: 'customers', flow: null }, change: noop }),
  );
  assert.match(html, /aria-label="查看哪一类已归档记录"/);
  assert.match(html, /<option value="customers" selected="">客户<\/option>/);
  assert.match(html, /<option value="flow:delivery">送货<\/option>/);
  const flow = renderToStaticMarkup(
    h(lifecyclePagesForApp.TrashPage, { selection: { entity: 'orders', flow: 'arrival' }, change: noop }),
  );
  assert.match(flow, /<option value="flow:arrival" selected="">到货<\/option>/);
});

test('删除窗：打开就是“删除”窗口，还没查到会一起处理的记录时确认按钮不能点', () => {
  const html = renderToStaticMarkup(
    h(lifecyclePagesForApp.DatabaseDeleteDialog, {
      module: 'customers',
      rows: [{ id: 1, version: 1, name: '虚构客户甲' }],
      close: noop,
      done: noop,
    }),
  );
  assert.match(html, /role="dialog"/);
  assert.match(html, /删除/);
  assert.match(html, /虚构客户甲/);
  assert.match(html, /<button[^>]*disabled=""[^>]*>确认删除<\/button>/);
});
