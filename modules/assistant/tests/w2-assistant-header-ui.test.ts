// 助手窗口顶部“更多”菜单按角色显示入口（modules/assistant/web/AssistantHeader.tsx）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import AssistantHeader from '../web/AssistantHeader.js';

test('助手窗口“更多”：插件与工具、管理提示词只给超级管理员账号，记忆人人都有', () => {
  const none = () => {};
  const header = (superAdmin: boolean) =>
    renderToStaticMarkup(
      createElement(AssistantHeader, {
        docked: true,
        phone: false,
        large: false,
        floatingLauncher: true,
        signedIn: true,
        superAdmin,
        busy: false,
        newDisabled: false,
        sessionLocked: false,
        speaker: undefined,
        speakTick: 0,
        // 停靠时头部不能拖，拖动的处理不会挂上
        dragBind: { onPointerDown: none, onPointerMove: none, onPointerUp: none, onPointerCancel: none, onLostPointerCapture: none, onKeyDown: none },
        onNew: () => {},
        onPanelMode: () => {},
        onToggleLarge: () => {},
        onClear: () => {},
        onMemory: () => {},
        onRemove: () => {},
        onClose: () => {},
      }),
    );
  const admin = header(true),
    other = header(false);
  for (const item of ['插件与工具', '管理提示词']) {
    assert.match(admin, new RegExp(item));
    assert.doesNotMatch(other, new RegExp(item));
  }
  for (const html of [admin, other]) assert.match(html, />记忆</);
});
