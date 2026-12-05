// 一个财务请求只查一次会话：全站关卡和财务路由（中间件、地址）各认一次人，会话由 AuthManager.actor 按请求只读一次（内存库、虚构账号）
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../../core/server/index.js';
import { startHttp } from '../../../tests/support/http-fixture.js';

test('一个财务请求只查一次会话：关卡认了人，财务的中间件、地址里再认也不重读', async (t) => {
  const store = new Store(':memory:'),
    h = await startHttp(store);
  try {
    const reads = t.mock.method(h.auth.sessions, 'read');
    for (const path of ['/finance/settings', '/finance/accounts']) {
      reads.mock.resetCalls();
      const response = await h.send(path, undefined, h.cookie);
      assert.equal(response.status, 200, path);
      assert.equal(reads.mock.callCount(), 1, path + ' 只查一次会话');
    }
  } finally {
    await h.close();
    store.close();
  }
});
