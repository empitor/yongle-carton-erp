// 插座 salesEditorForImport 的验收测试（插座在 modules/sales/web/sockets/sales-editor-for-import.ts）：只经 modules/sales/web/editor-pages.ts 拿插座值。
// 收件箱转订单按需加载的订单编辑窗：新建窗、对照原文和原文件链接。只渲染，不连服务，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { salesEditorForImport } from '../../web/editor-pages.js';

test('订单编辑窗：新建订单，上方对照收件原文和原文件下载链接', () => {
  const html = renderToStaticMarkup(
    h(salesEditorForImport.OrderEditor, {
      customers: [],
      products: [],
      close: () => {},
      saved: () => {},
      source: { title: '收件箱原文', text: '虚构原文', file: { name: '虚构订单.pdf', url: '/api/inbox/1/file' } },
    }),
  );
  assert.match(html, /role="dialog"/);
  assert.match(html, /新建订单/);
  assert.match(html, /收件箱原文/);
  assert.match(html, /虚构原文/);
  assert.match(html, /href="\/api\/inbox\/1\/file"/);
});
