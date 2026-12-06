// 插座 lifecycleForApp（服务端，插座在 modules/lifecycle/server/sockets/lifecycle-for-app.ts）：装配挂的两组地址，
// 业务界面的删除（预览、按预览删）和六类档案的批量归档恢复。前端 lifecycleWebForApp 的验收在 lifecycle-web-for-app.test.ts。
// 重写删除归档时靠这些测试判断插座有没有接对。在随机端口起只挂这两组地址的服务，虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import express from 'express';
import { z } from 'zod';
import { localAdministratorActor, type Actor, type RequestAuth, type Store } from '../../../core/server/index.js';
import { lifecycleForAdmin, lifecycleForApp } from '../../server/index.js';
import { pageActor } from '../../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';
import { listen } from '../../../../tests/support/http-fixture.js';

const owner = localAdministratorActor(
  pageActor({ id: 'lifecycle-app-owner', name: '虚构维护', role: 'super_admin', permissions: ['business:edit'], superAdminMode: true, superAdminUntil: Date.now() + 3600000 }),
);

/** 认谁都是 who 的登录（凭证由装配统一查，这里不查） */
const authAs = (who: Actor): RequestAuth => ({
  csrf: 'fictional',
  actor: () => who,
  signedIn: () => who,
  sessionBinding: () => 'fictional-session',
  requireCsrf: () => undefined,
  verifyPassword: async () => who,
});

async function serve(store: Store, auth?: RequestAuth) {
  const app = express();
  app.use(express.json());
  if (auth) app.use('/api/deletions', lifecycleForApp.deletionRouter(store, auth));
  app.use('/api', lifecycleForApp.lifecycleRouter(store, auth));
  return listen(app);
}
const post = (url: string, body: unknown) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('lifecycleRouter：POST /api/<档案>/batch 批量归档；没给登录的一律拒绝', async () => {
  const base = businessBase(owner);
  const open = await serve(base.store, authAs(owner));
  const closed = await serve(base.store);
  try {
    const customer = base.customer({ name: '虚构路由客户' });
    const body = { action: 'archive', items: [{ id: customer.id, version: customer.version }] };
    assert.equal((await post(closed.api + '/customers/batch', body)).status, 403);
    const res = await post(open.api + '/customers/batch', body);
    assert.equal(res.status, 200);
    const { results } = z.object({ results: z.array(z.object({ success: z.boolean() }).loose()) }).parse(await res.json());
    assert.deepEqual(results.map((r) => r.success), [true]);
  } finally {
    await open.close();
    await closed.close();
    base.store.close();
  }
});

test('deletionRouter：POST /api/deletions/preview 给范围摘要，POST /api/deletions/execute 按预览删', async () => {
  const base = businessBase(owner);
  const served = await serve(base.store, authAs(owner));
  try {
    const customer = base.customer({ name: '虚构待删路由客户' });
    const selection = { module: 'customers', items: [{ id: customer.id, version: customer.version }] };
    const preview = await post(served.api + '/deletions/preview', selection);
    assert.equal(preview.status, 200);
    const { digest } = z.object({ digest: z.string() }).loose().parse(await preview.json());
    const done = await post(served.api + '/deletions/execute', { ...selection, deletionDigest: digest, requestId: randomUUID() });
    assert.equal(done.status, 200);
    assert.deepEqual(lifecycleForAdmin.businessRecords(base.store, 'customers', [customer.id], true), []);
  } finally {
    await served.close();
    base.store.close();
  }
});
