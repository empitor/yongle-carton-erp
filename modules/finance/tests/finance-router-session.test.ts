// 财务路由（modules/finance/server/router.ts）一个请求只认一次人：中间件认过的，地址里取操作人直接用，不再查一次会话（内存库、虚构账号）
import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import type { RequestAuth } from '../../core/server/index.js';
import { Store } from '../../core/server/index.js';
import { financePermissions } from '../../core/shared/index.js';
import { financeRouter } from '../server/index.js';
import { pageActor } from '../../../tests/support/actor-fixture.js';
import { listen, testProblems } from '../../../tests/support/http-fixture.js';

const viewer = pageActor({ id: 'viewer', name: '虚构财务', permissions: [...financePermissions] });

test('一个财务请求只查一次会话：中间件认了人，地址里直接用', async () => {
  let lookups = 0;
  const auth: RequestAuth = {
    csrf: 'test-csrf',
    actor: () => {
      lookups++;
      return viewer;
    },
    signedIn: () => viewer,
    sessionBinding: () => 'test-binding',
    requireCsrf: () => {},
    verifyPassword: async () => viewer,
  };
  const store = new Store(':memory:');
  const app = express();
  app.use(express.json());
  app.use('/api/finance', financeRouter(store, auth, testProblems()));
  const served = await listen(app);
  try {
    for (const path of ['/finance/settings', '/finance/accounts']) {
      lookups = 0;
      const response = await fetch(served.api + path);
      assert.equal(response.status, 200, path);
      assert.equal(lookups, 1, path + ' 只查一次会话');
    }
  } finally {
    await served.close();
    store.close();
  }
});
