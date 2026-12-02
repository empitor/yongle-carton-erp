// 地址栏上的页面（src/app-shell.ts 的 useHashPage）第一次画就按账号能进的页定：出纳这类纯财务账号打开
// “今日”等业务页面的地址，第一次画出来就是财务概览，不先挂一下业务页面（挂一下就会发出几个被服务器拒掉的请求）。
// 渲染成 HTML 只走第一次渲染、不跑 effect，正好看“改地址之前”画的是哪一页。
import '../../shared/business-pages/index.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { useHashPage } from '../../src/app-shell.js';

function ShownPage({ financeOnly }: { financeOnly: boolean }) {
  return useHashPage(financeOnly).page;
}

/** 地址栏是 hash 时第一次画出哪一页（页面读 location.hash，测试里临时给一个） */
function firstPage(hash: string, financeOnly: boolean) {
  Object.defineProperty(globalThis, 'location', { value: { hash }, configurable: true });
  try {
    return renderToStaticMarkup(h(ShownPage, { financeOnly }));
  } finally {
    Reflect.deleteProperty(globalThis, 'location');
  }
}

test('纯财务账号打开业务页面、空地址、认不出的地址，第一次画的就是财务概览', () => {
  for (const hash of ['#dashboard', '#orders', '#inbox', '', '#不认识的页'])
    assert.equal(firstPage(hash, true), 'finance', hash || '（空地址）');
});

test('纯财务账号打开财务页面照地址画；能看业务的账号照地址画，空地址是今日', () => {
  assert.equal(firstPage('#finance-cash', true), 'finance-cash');
  assert.equal(firstPage('#orders', false), 'orders');
  assert.equal(firstPage('', false), 'dashboard');
});
