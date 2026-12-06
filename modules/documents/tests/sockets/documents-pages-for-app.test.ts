// 插座 documentsPagesForApp 的验收测试（插座在 modules/documents/web/sockets/documents-pages-for-app.ts）：只经 modules/documents/web/pages.ts 拿插座值。
// 插槽 DocumentExport 的导出窗：送货单和订货单各开各的窗口。只渲染，不连服务，虚构单据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { documentsPagesForApp } from '../../web/pages.js';

const noop = () => {};

test('导出窗：送货单开送货单的导出窗，订货单开订货单的窗口', () => {
  const delivery = renderToStaticMarkup(
    h(documentsPagesForApp.DocumentExport, {
      kind: 'delivery', doc: { id: 1, number: 'SH-虚构-1', version: 1, status: 'pending' }, close: noop, done: noop,
    }),
  );
  assert.match(delivery, /role="dialog"/);
  assert.match(delivery, /SH-虚构-1/);
  const purchase = renderToStaticMarkup(
    h(documentsPagesForApp.DocumentExport, { kind: 'purchase', purchaseIds: [1, 2], close: noop, done: noop }),
  );
  assert.match(purchase, /role="dialog"/);
  assert.doesNotMatch(purchase, /SH-虚构-1/);
});
