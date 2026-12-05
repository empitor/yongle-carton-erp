// 服务器升级后页面自己刷新：什么时候刷、什么时候等、什么时候只留提示（纯判断）；请求入口按版本头记下、清掉服务器已升级；
// 装上的监听（reloadAfterUpgrade）按页面藏没藏、弹层、请求在途、页面登记表刷新。
// 不开浏览器：fetch、window、document、sessionStorage、location 换成替身，时间用只管这条测试的假计时器（tests/support/scoped-timers.ts），回答是虚构的。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APP_VERSION, APP_VERSION_HEADER } from '../shared/index.js';
import { request } from '../web/http.js';
import { registerBackLayer } from '../web/back-layers.js';
import { UPGRADE_QUIET_MS, holdUnsaved, reloadAfterUpgrade, serverUpgrade, upgradeStep, type UpgradeStep } from '../web/server-upgrade.js';
import { stubBrowser } from '../../../tests/support/browser-fixture.js';
import { scopedTimers } from '../../../tests/support/scoped-timers.js';

const calm = { autoReloadPage: true, unsaved: false, reloadedBefore: false, openLayers: false, hidden: true, quiet: true };

test('登记过的页面藏着、没有没存的内容、请求停了才马上刷新；有弹层等关掉；请求没停等一阵；别的只留提示', () => {
  const cases: [string, Partial<typeof calm>, UpgradeStep][] = [
    ['藏着、什么都没开、请求停了', {}, 'reload'],
    ['看得见：不硬刷，等藏起来', { hidden: false }, 'stay'],
    ['开着窗口或详情面板：等都关掉再看', { openLayers: true }, 'after-layers'],
    ['看得见又开着窗口：也是等关掉', { hidden: false, openLayers: true }, 'after-layers'],
    ['有请求在途或刚停：等停一阵再看', { quiet: false }, 'after-quiet'],
    ['看得见又有请求在途：等藏起来', { hidden: false, quiet: false }, 'stay'],
    ['页面没登记能自动刷新（页上直接改的、没登录的）：只留提示', { autoReloadPage: false }, 'stay'],
    ['没登记的页面开着窗口：也不等', { autoReloadPage: false, openLayers: true }, 'stay'],
    ['有没存的内容（离开提醒、组件登记的）：藏着也不刷', { unsaved: true }, 'stay'],
    ['这一版已经刷新过一次（刷新后还是旧页面）：不再刷', { reloadedBefore: true }, 'stay'],
  ];
  for (const [what, page, step] of cases) assert.equal(upgradeStep({ ...calm, ...page }), step, what);
});

/** 请求入口的替身：每发一次回一个带给定版本头的回答（null 是不带头） */
function answering(headers: (string | null)[]) {
  return stubBrowser(() => {
    const version = headers.shift();
    return new Response('{}', { status: 200, headers: version ? { [APP_VERSION_HEADER]: version } : {} });
  });
}
const send = (times = 1) => Array.from({ length: times }).reduce<Promise<unknown>>((p) => p.then(() => request('/api/auth/state')), Promise.resolve());

test('请求入口：版本头和网页自己的不一样就记下，同一个版本只通知一次；又一样了（换回旧版）就清掉', async () => {
  const browser = answering([null, APP_VERSION, '99.0.0', '99.0.0', null, '99.0.1', APP_VERSION, APP_VERSION]);
  const seen: (string | null)[] = [];
  const stop = serverUpgrade.subscribe(() => seen.push(serverUpgrade.current()));
  try {
    assert.equal(serverUpgrade.current(), null, '还没发现升级');
    await send(8);
    assert.deepEqual(seen, ['99.0.0', '99.0.1', null], '没带头、和自己一样的不算；同一版不重复；又升级再通知；换回本页的版本清掉一次');
    assert.equal(serverUpgrade.current(), null);
  } finally {
    stop();
    browser.restore();
  }
});

/** 页面替身：藏没藏、离开提醒、sessionStorage、刷新次数；用完还原 */
function stubPage(headers: (string | null)[]) {
  const browser = answering(headers);
  const doc = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
  const stored = new Map<string, string>();
  const page = {
    reloads: 0,
    allowed: true,
    show(state: 'hidden' | 'visible') {
      doc.visibilityState = state;
      doc.dispatchEvent(new Event('visibilitychange'));
    },
  };
  const saved = (['document', 'sessionStorage', 'location'] as const).map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  );
  Object.defineProperty(window, 'onbeforeunload', { value: null, writable: true, configurable: true });
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true });
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v) },
    configurable: true,
  });
  Object.defineProperty(globalThis, 'location', { value: { reload: () => page.reloads++ }, configurable: true });
  const timers = scopedTimers(null, { apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const uninstall = reloadAfterUpgrade(() => page.allowed);
  return Object.assign(page, {
    send,
    timers,
    async restore() {
      // 换回本页的版本：清掉记录，下一条用例从“没发现升级”开始
      headers.splice(0, headers.length, APP_VERSION);
      await send();
      uninstall();
      timers.reset();
      browser.restore();
      for (const [key, descriptor] of saved)
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
    },
  });
}
/** 弹层关掉后 back-layers 在微任务里通知，等它走完 */
const settle = () => new Promise<void>((done) => queueMicrotask(done));

test('装上的监听：藏着时发现升级，等请求停一阵再刷新；同一版只自动刷一次', async () => {
  const page = stubPage(['99.0.0', '99.0.0']);
  try {
    await page.send();
    assert.equal(page.reloads, 0, '刚收到回答（请求刚停）不马上刷');
    page.timers.tick(UPGRADE_QUIET_MS);
    assert.equal(page.reloads, 1, '停了一阵后刷新');
    page.show('visible');
    page.show('hidden');
    await page.send();
    page.timers.tick(UPGRADE_QUIET_MS * 2);
    assert.equal(page.reloads, 1, '这一版刷过一次，刷新后还是旧页面也不再刷');
  } finally {
    await page.restore();
  }
});

test('装上的监听：开着弹层不刷，关掉后再等请求停一阵；看得见只等藏起来；没登记的页面不刷；换回旧版就不等了', async () => {
  const page = stubPage(['99.0.1', '99.0.2', '99.0.3']);
  try {
    const close = registerBackLayer({ close: () => {}, busy: () => false, abovePage: () => false });
    await page.send();
    page.timers.tick(UPGRADE_QUIET_MS * 2);
    assert.equal(page.reloads, 0, '弹层开着');
    close();
    await settle();
    page.timers.tick(UPGRADE_QUIET_MS);
    assert.equal(page.reloads, 1, '弹层关掉、请求停了一阵后刷新');

    page.show('visible');
    await page.send();
    page.timers.tick(UPGRADE_QUIET_MS * 2);
    assert.equal(page.reloads, 1, '看得见时不刷');
    page.show('hidden');
    assert.equal(page.reloads, 2, '藏起来（请求早停了）马上刷新');

    page.allowed = false;
    await page.send();
    page.timers.tick(UPGRADE_QUIET_MS * 2);
    page.show('visible');
    page.show('hidden');
    assert.equal(page.reloads, 2, '没登记能自动刷新的页面：只留提示');
  } finally {
    await page.restore();
  }
  assert.equal(serverUpgrade.current(), null, '换回本页的版本后记录清掉');
});

test('装上的监听：登记了没存的内容（如助手输入框里没发的话）不刷，撤销后页面再藏起来就刷', async () => {
  const page = stubPage(['99.0.5']);
  try {
    const release = holdUnsaved();
    await page.send();
    page.timers.tick(UPGRADE_QUIET_MS * 2);
    page.show('visible');
    page.show('hidden');
    assert.equal(page.reloads, 0, '登记着没存的内容');
    release();
    page.show('visible');
    page.show('hidden');
    assert.equal(page.reloads, 1, '撤销后藏起来就刷新');
  } finally {
    await page.restore();
  }
});

test('装上的监听：等请求停的时候服务器换回本页的版本，就不刷了', async () => {
  const page = stubPage(['99.0.4', APP_VERSION]);
  try {
    await page.send();
    await page.send();
    page.timers.tick(UPGRADE_QUIET_MS * 2);
    assert.equal(page.reloads, 0);
    assert.equal(serverUpgrade.current(), null);
  } finally {
    await page.restore();
  }
});
