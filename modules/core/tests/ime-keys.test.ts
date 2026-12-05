// 输入框里的回车是不是输入法上屏（modules/core/web/ime-keys.ts）：可搜索下拉、全局搜索、助手输入框共用。纯函数，不起浏览器。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { imeKey } from '../web/ime-keys.js';

test('普通回车不归输入法', () => {
  assert.equal(imeKey({ isComposing: false, keyCode: 13 }), false);
});

test('Chrome、火狐选字中的按键（isComposing）归输入法', () => {
  assert.equal(imeKey({ isComposing: true, keyCode: 13 }), true);
  assert.equal(imeKey({ isComposing: true, keyCode: 229 }), true);
});

test('Safari 拼音选字按回车上屏：选字结束先到、isComposing 已是假，只有按键码 229，也归输入法', () => {
  assert.equal(imeKey({ isComposing: false, keyCode: 229 }), true);
});
