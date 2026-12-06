// 插座 accountsWebForApp 的验收测试（插座在 modules/accounts/web/sockets/accounts-web-for-app.ts）：只经 modules/accounts/web/index.ts 拿插座值。
// 登录页的几个请求带页面凭证、没办成说原因；改密码、进出超级管理员模式、退出登录、读和解析会话。替身 fetch，虚构账号。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { json, signedIn, stubBrowser } from '../../../../tests/support/browser-fixture.js';
import { accountsWebForApp } from '../../web/index.js';

const parsed = (body: unknown): unknown => (body ? JSON.parse(String(body)) : undefined);
/** 除登录状态以外发出的请求：方法、地址、正文 */
const sent = (calls: readonly { url: string; init?: RequestInit }[]) =>
  calls
    .filter((c) => !(c.url.endsWith('/api/auth/state') && !c.init?.method))
    .map((c) => [c.init?.method ?? 'GET', c.url, parsed(c.init?.body)]);

test('登录页：建管理员、登录、申请、忘记密码带页面凭证；没办成说服务端给的原因', async () => {
  const browser = stubBrowser((url) =>
    url.endsWith('/api/auth/login') ? json(401, { message: '账号或密码不对' }) : new Response(null, { status: 204 }),
  );
  try {
    await accountsWebForApp.setup('csrf-fake', { name: '虚构管理员', password: 'Pw-虚构-123456' });
    await accountsWebForApp.apply('csrf-fake', { name: '虚构业务员', password: 'Pw-虚构-123456', note: '虚构说明' });
    await accountsWebForApp.forgot('csrf-fake', { name: '虚构业务员' });
    await assert.rejects(accountsWebForApp.login('csrf-fake', { name: '虚构业务员', password: '错的' }), /账号或密码不对/);
    assert.deepEqual(
      browser.calls.map((c) => [c.url, new Headers(c.init?.headers).get('X-ERP-Auth-Token')]),
      [
        ['/api/auth/setup', 'csrf-fake'],
        ['/api/auth/apply', 'csrf-fake'],
        ['/api/auth/forgot', 'csrf-fake'],
        ['/api/auth/login', 'csrf-fake'],
      ],
    );
    assert.deepEqual(parsed(browser.calls[2].init?.body), { name: '虚构业务员' });
  } finally {
    browser.restore();
  }
});

test('改密码、进出超级管理员模式：地址和正文', async () => {
  const browser = stubBrowser((url) => (url.endsWith('/api/auth/state') ? signedIn() : json(200, { ok: true })));
  try {
    await accountsWebForApp.changePassword('旧-虚构', '新-虚构-123456');
    await accountsWebForApp.changeSuperMode(true, '本人-虚构');
    await accountsWebForApp.changeSuperMode(false, '');
    assert.deepEqual(sent(browser.calls), [
      ['POST', '/api/auth/password', { current: '旧-虚构', password: '新-虚构-123456' }],
      ['POST', '/api/auth/super-admin/enter', { password: '本人-虚构' }],
      ['POST', '/api/auth/super-admin/exit', {}],
    ]);
  } finally {
    browser.restore();
  }
});

test('退出登录：发退出请求，地址换回首页再重新加载', async () => {
  const browser = stubBrowser((url) => (url.endsWith('/api/auth/state') ? signedIn() : json(200, { ok: true })));
  const did: string[] = [];
  Object.defineProperty(globalThis, 'history', {
    value: { replaceState: (_s: unknown, _t: string, href: string) => did.push('地址 ' + href) },
    configurable: true,
  });
  Object.defineProperty(globalThis, 'location', { value: { hash: '', reload: () => did.push('重新加载') }, configurable: true });
  try {
    await accountsWebForApp.signOut();
    assert.deepEqual(sent(browser.calls), [['POST', '/api/auth/logout', {}]]);
    assert.deepEqual(did, ['地址 #dashboard', '重新加载']);
  } finally {
    browser.restore();
    Reflect.deleteProperty(globalThis, 'history');
    Reflect.deleteProperty(globalThis, 'location');
  }
});

test('会话：读不带缓存；解析认得登录状态，网关错误页这类不当作会话', async () => {
  const browser = stubBrowser(() => signedIn());
  try {
    const response = await accountsWebForApp.session.read({ quiet: true });
    assert.equal(browser.calls[0].url, '/api/auth/state');
    assert.equal(browser.calls[0].init?.cache, 'no-store');
    const session = accountsWebForApp.session.parse(await response.json());
    assert.equal(session?.actor?.name, '虚构用户');
    assert.equal(accountsWebForApp.session.parse('<html>网关错误</html>'), null);
  } finally {
    browser.restore();
  }
});
