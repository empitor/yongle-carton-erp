/**
 * 改订单时版本对不上（别处先改过）：本机管理员（连带改单据的那条路，save-order.ts 的 saveMaintenanceOrder）
 * 和不是本机管理员的（普通改单，orders.ts 的 updateOrderRow）都回 409、同一句话，订单不动。走 HTTP，虚构数据。
 * 同一个最高管理员带上代理头就不算本机（和从域名进来一样），省得另建账号、多算几次密码。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { Store } from '../../core/server/index.js';
import { AuthManager } from '../../accounts/server/index.js';
import '../../flow/server/index.js';
import { orderSchema } from '../shared/index.js';
import { startHttp, stateActor } from '../../../tests/support/http-fixture.js';
import { actor } from '../../../tests/support/actor-fixture.js';
import { businessBase, standardRecords } from '../../../tests/support/business-base-fixture.js';
import { salesWrites } from '../../../tests/support/sales-writes.js';

const pass = 'Fictional-pass-123';
/** 带上这个头的请求按经过代理、不在本机算 */
const viaProxy = { 'X-Forwarded-For': '127.0.0.1' };
const answer = z.looseObject({ message: z.string() });

test('改订单版本对不上：本机管理员和不是本机管理员的都回 409、同一句话，订单不动', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'erp-order-conflict-')),
    store = new Store(':memory:');
  const base = businessBase(actor, store),
    { customer, product } = standardRecords(base);
  const order = base.order(customer, [{ productId: product.id, quantity: 100, unitPriceCents: 120 }]);
  const h = await startHttp(store, {
    auth: new AuthManager(join(dir, 'users.sqlite'), () => Date.now(), { localAdministration: true }),
    admin: { name: '虚构最高管理员', password: pass },
  });
  try {
    const state = async (headers: Record<string, string>) =>
      stateActor(z.record(z.string(), z.unknown()).parse(await (await h.send('/auth/state', undefined, h.cookie, { headers })).json()));
    assert.equal((await state({}))?.localAdministrator, true, '最高管理员在本机登录就是本机管理员');
    assert.equal((await state(viaProxy))?.localAdministrator, undefined, '经过代理的不是');
    const stale = { ...orderSchema.parse(order), version: order.version + 1, notes: '虚构过期的改动' };
    const messages = [];
    for (const headers of [{}, viaProxy]) {
      const r = await h.send('/orders/' + order.id, stale, h.cookie, { method: 'PUT', headers });
      assert.equal(r.status, 409);
      messages.push(answer.parse(await r.json()).message);
    }
    assert.deepEqual(messages, ['记录已被其他页面修改，请刷新后重试', '记录已被其他页面修改，请刷新后重试'], '两边看到的提示一样');
    assert.equal(salesWrites(store).order(order.id)?.version, order.version, '订单没被改');
  } finally {
    await h.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
