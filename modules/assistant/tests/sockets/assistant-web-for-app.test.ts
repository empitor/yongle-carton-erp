// 插座 assistantWebForApp 的验收测试（插座在 modules/assistant/web/sockets/assistant-web-for-app.ts）：只经 modules/assistant/web/index.ts 拿插座值。
// 首屏就挂着的助手入口：界面上的名字、顶栏入口跟着收起方式显示、手机底部导航的不动小图标。只渲染，不连服务。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { assistantWebForApp } from '../../web/index.js';

test('界面上的名字是小甬小勒', () => {
  assert.equal(assistantWebForApp.displayName, '小甬小勒');
});

/** 收起方式记成 mode（null 是没记过），渲染一次读顶栏入口要不要显示 */
function topbarEntryWith(mode: string | null) {
  const localStorage = { getItem: (key: string) => (key.includes('launcher') ? mode : null) };
  Object.defineProperty(globalThis, 'window', { value: { localStorage }, configurable: true });
  let shown: boolean | undefined;
  function Topbar() {
    shown = assistantWebForApp.useTopbarEntry();
    return null;
  }
  try {
    renderToStaticMarkup(h(Topbar));
  } finally {
    Reflect.deleteProperty(globalThis, 'window');
  }
  return shown;
}

test('顶栏入口：收起方式选了“放到顶栏”才显示；没选过、选悬浮小人不显示', () => {
  assert.equal(topbarEntryWith('docked'), true);
  assert.equal(topbarEntryWith('floating'), false);
  assert.equal(topbarEntryWith(null), false);
});

test('手机底部导航的小图标：两个精灵，不动', () => {
  const html = renderToStaticMarkup(h(assistantWebForApp.YlSpirits, { still: true }));
  assert.match(html, /data-still="1"/);
  assert.match(html, /yl-box/);
});
