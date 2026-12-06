// 插座 assistantPagesForApp 的验收测试（插座在 modules/assistant/web/sockets/assistant-pages-for-app.ts）：只经 modules/assistant/web/pages.ts 拿插座值。
// 装配按需加载的全局助手、设置“高级”页签的插件与工具。只渲染，没登录，不连服务。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { assistantPagesForApp } from '../../web/pages.js';

test('全局助手：挂一个助手区；没打开时是悬浮小人（没选过放到顶栏），不出聊天窗口', () => {
  // 面板读收起方式、悬浮位置和屏幕大小：都没记过，桌面宽屏，没有 matchMedia
  const screen = { localStorage: { getItem: () => null }, innerWidth: 1280, innerHeight: 800 };
  Object.defineProperty(globalThis, 'window', { value: screen, configurable: true });
  Object.defineProperty(globalThis, 'document', { value: { documentElement: { clientWidth: 1280 } }, configurable: true });
  try {
    const html = renderToStaticMarkup(h(assistantPagesForApp.GlobalAssistant));
    assert.match(html, /<aside data-global-assistant="true"/);
    assert.match(html, /aria-label="打开小甬小勒"/);
    assert.doesNotMatch(html, /role="dialog"/);
  } finally {
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'document');
  }
});

test('插件与工具：标题是插件与工具，没登录不读、说一句', () => {
  const html = renderToStaticMarkup(h(assistantPagesForApp.AssistantPlugins));
  assert.match(html, /<h2>插件与工具<\/h2>/);
  assert.match(html, /登录/);
});
