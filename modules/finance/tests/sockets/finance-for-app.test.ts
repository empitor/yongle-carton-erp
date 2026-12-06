// 插座 financeForApp（服务端，插座在 modules/finance/server/sockets/finance-for-app.ts）：只经 modules/finance/server/index.ts 拿插座值。
// 财务的地址挂在 /api/finance 下：没登录回 401，没有财务权限的账号回 403。只用内存库和虚构账号。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ProblemLog, Store } from '../../../core/server/index.js';
import { financeForApp } from '../../server/index.js';
import { fixedAuth, mountRouter } from '../../../../tests/support/http-fixture.js';
import { pageActor } from '../../../../tests/support/actor-fixture.js';

const staff = pageActor({ id: 'finance-staff', name: '虚构业务员', permissions: ['business:edit'], role: 'admin' });

test('财务的地址：没登录回 401，没有财务权限回 403', async () => {
  const store = new Store(':memory:');
  const problems = new ProblemLog();
  const signedOut = await mountRouter('/api/finance', financeForApp.router(store, undefined, problems));
  const noFinance = await mountRouter('/api/finance', financeForApp.router(store, fixedAuth(staff), problems));
  try {
    assert.equal((await fetch(signedOut.api + '/finance/summary')).status, 401);
    assert.equal((await fetch(noFinance.api + '/finance/summary')).status, 403);
  } finally {
    await Promise.all([signedOut.close(), noFinance.close()]);
    problems.close();
    store.close();
  }
});
