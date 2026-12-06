// 收件箱转订单窗的原文展示和建好后的提示（modules/import/web/InboxOrderDialog.tsx）；订单和已处理一起办成见 tests/flows/inbox-order.test.ts。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { salesEditorForImport } from '../../sales/web/editor-pages.js';
import { inboxOrderSaved, inboxOrderSource } from '../web/InboxOrderDialog.js';

const { OrderEditor } = salesEditorForImport;

test('订单编辑窗：不传对照原文时不显示原文区，传入后显示原文和下载链接', () => {
  const plain = renderToStaticMarkup(
    h(OrderEditor, { customers: [], products: [], close: () => {}, saved: () => {} }),
  );
  assert.doesNotMatch(plain, /<aside\b/, '没传对照原文时不显示原文区');
  const source = inboxOrderSource({
    status: 'pending',
    senderName: '虚构李工',
    conversation: '虚构客户群',
    text: '外箱加急 500 只',
    fileName: '说明.txt',
  }, '/api/inbox/7/file');
  const withSource = renderToStaticMarkup(
    h(OrderEditor, { customers: [], products: [], source, close: () => {}, saved: () => {} }),
  );
  assert.match(withSource, /aria-label="收件箱原文"/);
  assert.match(withSource, /虚构李工 · 虚构客户群/);
  assert.match(withSource, /保存订单时一起标为已处理/);
  assert.match(withSource, /外箱加急 500 只/);
  assert.match(withSource, /href="\/api\/inbox\/7\/file"/);
  assert.match(withSource, /下载 说明\.txt/);
});

test('收件箱建订单：建好后的提示在订单的保存提示后面接一句收件已标为已处理', () => {
  assert.equal(inboxOrderSaved('订单 SO-虚构-7 已建立并确认。'), '订单 SO-虚构-7 已建立并确认，收件已标为已处理。');
  assert.equal(inboxOrderSaved('订单 SO-虚构-7 已建立，待确认。'), '订单 SO-虚构-7 已建立，待确认，收件已标为已处理。');
});
