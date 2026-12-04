// 程序版本头只给登录了的回答（开着不关的页面拿它发现服务器升级了）；没登录的不带，和健康检查一样版本号不对外
// （内存库，虚构账号）
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startHttp, testAdmin } from '../support/http-fixture.js';
import { APP_VERSION, APP_VERSION_HEADER } from '../../modules/core/shared/index.js';
import { Store } from '../../modules/core/server/index.js';

test('登录了的接口回答带版本头，值是服务器的程序版本；没登录的不带', async () => {
  const store = new Store(':memory:');
  const h = await startHttp(store);
  try {
    const cookie = await h.login(testAdmin.name, testAdmin.password);
    const answers = {
      登录后读登录状态: await h.send('/auth/state', undefined, cookie),
      登录后读数据: await h.send('/customers', undefined, cookie),
      登录后没有的地址: await h.send('/no-such-api', undefined, cookie),
      没登录读登录状态: await h.send('/auth/state'),
      没登录被拒: await h.send('/customers'),
      没登录的健康检查: await h.send('/health'),
    };
    assert.deepEqual(
      Object.entries(answers).map(([what, r]) => [what, r.status, r.headers.get(APP_VERSION_HEADER)]),
      [
        ['登录后读登录状态', 200, APP_VERSION],
        ['登录后读数据', 200, APP_VERSION],
        ['登录后没有的地址', 404, APP_VERSION],
        ['没登录读登录状态', 200, null],
        ['没登录被拒', 401, null],
        ['没登录的健康检查', 200, null],
      ],
    );
  } finally {
    await h.close();
    store.close();
  }
});
