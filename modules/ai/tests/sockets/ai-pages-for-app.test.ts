// 插座 aiPagesForApp 的验收测试（插座在 modules/ai/web/sockets/ai-pages-for-app.ts）：只经 modules/ai/web/pages.ts 拿插座值。
// 设置里的 API 配置页和提示词页。只渲染，不连服务，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { aiPagesForApp } from '../../web/pages.js';

test('API 配置页：填 DeepSeek 密钥，还没填时说还没填', () => {
  const html = renderToStaticMarkup(h(aiPagesForApp.AiSettingsPage));
  assert.match(html, /aria-label="DeepSeek 密钥"/);
  assert.match(html, /还没填密钥/);
});

test('提示词页：画出这个模块的预设', () => {
  const html = renderToStaticMarkup(h(aiPagesForApp.PromptSettingsPage, { module: 'sales-order', editable: false }));
  assert.match(html, /预设/);
});
