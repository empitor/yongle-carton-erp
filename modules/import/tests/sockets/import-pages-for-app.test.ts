// 插座 importPagesForApp 的验收测试（插座在 modules/import/web/sockets/import-pages-for-app.ts）：只经 modules/import/web/pages.ts 拿插座值。
// 装配按需加载的 AI 导入页，和收件转订单窗（点了才下载的订单编辑窗等加载完再看）。只渲染，不连服务，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { prerenderToNodeStream } from 'react-dom/static';
import { importPagesForApp } from '../../web/pages.js';

/** 页面从地址读参数：没有浏览器，给一个只有 hash 的替身 */
function withLocation<T>(run: () => T) {
  Object.defineProperty(globalThis, 'location', { value: { hash: '#ai-import' }, configurable: true });
  try {
    return run();
  } finally {
    Reflect.deleteProperty(globalThis, 'location');
  }
}

/** 渲染到点了才下载的订单编辑窗也加载完 */
async function settled(node: ReactNode) {
  const { prelude } = await prerenderToNodeStream(node);
  let html = '';
  for await (const chunk of prelude) html += String(chunk);
  return html;
}

test('AI 导入页：能画出来', () => {
  const html = withLocation(() => renderToStaticMarkup(h(importPagesForApp.OrderImportPage)));
  assert.match(html, /AI 导入/);
});

test('收件转订单窗：订单编辑窗上方对照收件原文和原件', async () => {
  const html = await settled(
    h(importPagesForApp.InboxOrderDialog, {
      row: { id: 3, version: 1, status: 'pending', senderName: '虚构客户', conversation: '虚构群', text: '要 100 只', fileName: '虚构.xlsx' },
      fileUrl: '/api/inbox/3/file',
      createOrder: () => Promise.resolve({ id: 1, number: 'DD-虚构-1' }),
      close: () => {},
    }),
  );
  assert.match(html, /收件箱原文/);
  assert.match(html, /虚构客户 · 虚构群/);
  assert.match(html, /要 100 只/);
});
