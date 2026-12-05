// 手机列表的选择模式（modules/core/web/select-mode.ts）：能不能进、退出时清掉勾选、列表没了自动退出
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  enterSelectMode,
  isSelecting,
  leaveSelectMode,
  registerSelectionClear,
  setSelectAvailable,
} from '../web/select-mode.js';
import { SelectModeButton } from '../web/SelectModeButton.js';
import { closeTopLayer, hasBackLayer } from '../web/back-layers.js';

let cleanup: (() => void)[] = [];
afterEach(() => {
  for (const off of cleanup) off();
  cleanup = [];
  setSelectAvailable(false);
});

test('这页没有能勾选的卡片列表时进不去选择模式', () => {
  enterSelectMode();
  assert.equal(isSelecting(), false);
  setSelectAvailable(true);
  enterSelectMode();
  assert.equal(isSelecting(), true);
});

test('退出选择模式时清掉各选择条的勾选；没进过不清', () => {
  const cleared: string[] = [];
  cleanup.push(registerSelectionClear(() => cleared.push('订单')));
  leaveSelectMode();
  assert.deepEqual(cleared, [], '没在选择模式里，不动勾选');
  setSelectAvailable(true);
  enterSelectMode();
  leaveSelectMode();
  assert.equal(isSelecting(), false);
  assert.deepEqual(cleared, ['订单']);
});

test('能勾选的列表没了（换页、窗口变宽）自动退出并清掉勾选', () => {
  const cleared: string[] = [];
  cleanup.push(registerSelectionClear(() => cleared.push('台账')));
  setSelectAvailable(true);
  enterSelectMode();
  setSelectAvailable(false);
  assert.equal(isSelecting(), false);
  assert.deepEqual(cleared, ['台账']);
});

test('选择模式算一层返回键：按返回先退出选择模式并清掉勾选，退出后这一层不在了', () => {
  const cleared: string[] = [];
  cleanup.push(registerSelectionClear(() => cleared.push('生产任务')));
  setSelectAvailable(true);
  enterSelectMode();
  assert.equal(hasBackLayer(), true);
  assert.equal(closeTopLayer(), 'closed');
  assert.equal(isSelecting(), false);
  assert.deepEqual(cleared, ['生产任务']);
  assert.equal(hasBackLayer(), false);
});

test('选择条卸掉后退出时不再调它的清除', () => {
  const cleared: string[] = [];
  const off = registerSelectionClear(() => cleared.push('采购单'));
  setSelectAvailable(true);
  enterSelectMode();
  off();
  leaveSelectMode();
  assert.deepEqual(cleared, []);
});

/** 让 useIsPhone 认成手机或电脑（非渲染场景没有 window） */
function screen(phone: boolean) {
  const query = { matches: phone, addEventListener() {}, removeEventListener() {} };
  const win = Object.assign(new EventTarget(), { matchMedia: () => query });
  Object.assign(globalThis, { window: win });
  cleanup.push(() => Reflect.deleteProperty(globalThis, 'window'));
  return win;
}

test('“选择”按钮：电脑上、没有能勾选的列表时不出；手机上写“选择”，进入后写“完成”并标已按下', () => {
  screen(true);
  assert.equal(renderToStaticMarkup(h(SelectModeButton)), '');
  setSelectAvailable(true);
  assert.match(renderToStaticMarkup(h(SelectModeButton)), /<button type="button" class="secondary select-mode-toggle" aria-pressed="false">选择<\/button>/);
  enterSelectMode();
  assert.match(renderToStaticMarkup(h(SelectModeButton)), /aria-pressed="true">完成<\/button>/);
});

test('“选择”按钮：电脑上有能勾选的列表也不出（勾选框一直在）', () => {
  screen(false);
  setSelectAvailable(true);
  assert.equal(renderToStaticMarkup(h(SelectModeButton)), '');
});

test('换页（地址的 # 变了）退出选择模式并清掉勾选：有缓存的列表换页时行不会先卸空', () => {
  const win = screen(true);
  const cleared: string[] = [];
  cleanup.push(registerSelectionClear(() => cleared.push('订单')));
  setSelectAvailable(true);
  enterSelectMode();
  win.dispatchEvent(new Event('hashchange'));
  assert.equal(isSelecting(), false);
  assert.deepEqual(cleared, ['订单']);
});
