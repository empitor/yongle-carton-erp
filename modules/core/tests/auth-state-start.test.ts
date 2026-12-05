// useAuthState（modules/core/web/auth-state.ts）起步就用记下的登录状态：按登录状态选字的地方不先闪一下“还没读到”。
// 只看第一次渲染的起始值（服务端渲染不跑 effect，不发请求）；之后的重读照旧，不在这里测。
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { forgetAuthState, rememberAuthState, useAuthState, type AuthState } from '../web/auth-state.js';

const signedIn: AuthState = {
  configured: true,
  actor: { id: 'fictional-user', name: '虚构用户', permissions: ['business:edit'] },
  csrf: 'csrf-fictional',
};
const signedOut: AuthState = { configured: true, actor: null, csrf: 'csrf-fictional' };
/** 第一次渲染时 useAuthState 给的：登录着的写名字，null 写“空” */
function Probe() {
  const auth = useAuthState();
  return h('span', null, auth === null ? '空' : (auth.actor?.name ?? '没登录'));
}
const firstRender = () => renderToStaticMarkup(h(Probe));

afterEach(() => {
  forgetAuthState();
  mock.timers.reset();
});

test('起始值：记下的是登录着的就直接用；没记、记下的是没登录的、记下超过一分钟的，从 null 起等重读', () => {
  mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  forgetAuthState();
  assert.equal(firstRender(), '<span>空</span>', '没记下');
  rememberAuthState(signedIn);
  assert.equal(firstRender(), '<span>虚构用户</span>', '记下的登录着');
  rememberAuthState(signedOut);
  assert.equal(firstRender(), '<span>空</span>', '记下的没登录：可能刚在别的标签页登录了，不先显示成没登录');
  rememberAuthState(signedIn);
  mock.timers.tick(60_000);
  assert.equal(firstRender(), '<span>空</span>', '记下超过一分钟');
});
