// 插座 overviewForApp（服务端，插座在 modules/overview/server/sockets/overview-for-app.ts）：只经 modules/overview/server/index.ts 拿插座值。
// 业务总览的地址挂在 /api 下（要不要登录由装配的请求关卡管）：读今日、读不在的订单的关联记录回 404。只用内存库和虚构账号。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { ProblemLog, Store } from '../../../core/server/index.js';
import { overviewForApp } from '../../server/index.js';
import { fixedAuth, mountRouter } from '../../../../tests/support/http-fixture.js';
import { pageActor } from '../../../../tests/support/actor-fixture.js';

const staff = pageActor({ id: 'overview-staff', name: '虚构业务员', permissions: ['business:edit'], role: 'admin' });

test('业务总览的地址：读今日，读不在的订单的关联记录回 404', async () => {
  const store = new Store(':memory:');
  const problems = new ProblemLog();
  const served = await mountRouter('/api', overviewForApp.router(store, fixedAuth(staff), problems));
  try {
    const today = await fetch(served.api + '/business/today');
    assert.equal(today.status, 200);
    assert.ok(z.record(z.string(), z.unknown()).safeParse(await today.json()).success);
    assert.equal((await fetch(served.api + '/business/orders/999/related')).status, 404);
  } finally {
    await served.close();
    problems.close();
    store.close();
  }
});
