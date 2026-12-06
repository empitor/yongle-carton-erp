// 插座 documentsWebForApp 的验收测试（插座在 modules/documents/web/sockets/documents-web-for-app.ts）：只经 modules/documents/web/index.ts 拿插座值。
// 设置总页里的单据模板设置页：打开时先读已保存的模板。只渲染，不连服务。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { documentsWebForApp } from '../../web/index.js';

test('单据模板设置页：没登录时说一句要先登录，模板还没读到时不画编辑表单', () => {
  const html = renderToStaticMarkup(h(documentsWebForApp.DocumentTemplateSettings));
  assert.match(html, /class="adm-template"/);
  assert.match(html, /<p class="adm-muted">请先登录账号。<\/p>/);
  assert.doesNotMatch(html, /<form/);
});
