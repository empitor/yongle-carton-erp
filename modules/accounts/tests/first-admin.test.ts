// 建首个管理员：核对密码排不上队时什么都没建、页面重发照常建好；两个同时来的只建出一个。虚构账号。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { Store, count } from '../../core/server/index.js';
import { serverBusy } from '../../core/shared/index.js';
import { AuthManager } from '../server/index.js';
import { HashQueue } from '../server/hash-queue.js';
import { hashGate } from './hash-gate.js';
import { cookieOf, startHttp, stateActor, testAdmin } from '../../../tests/support/http-fixture.js';

const answer = z.object({ message: z.string(), code: z.string().optional() });
const answerOf = async (r: Response) => answer.parse(await r.json());

/** 本机模式起服务、还没有管理员；核对密码的哈希能卡住，limits 是这道闸的上限 */
async function notSetUp(limits: ConstructorParameters<typeof HashQueue>[1] = {}) {
  const gate = hashGate(),
    store = new Store(':memory:');
  const auth = new AuthManager(':memory:', Date.now, { hashes: new HashQueue(gate.hash, limits) });
  const h = await startHttp(store, { admin: false, auth });
  return {
    gate,
    h,
    accounts: () => count(auth.db, 'SELECT COUNT(*) FROM users'),
    async close() {
      gate.release();
      await h.close();
      store.close();
    },
  };
}

test('建首个管理员时核对密码排不上队：回“服务器正忙”、一个账号都没建，页面重发照常建好并登录', async () => {
  // 同时只算 1 个、优先道不许排队：先有一个登录在算，建管理员一来就排不上
  const s = await notSetUp({ parallel: 1, priorityWaiting: 0 });
  try {
    const before = s.gate.calls;
    s.gate.hold();
    const other = s.h.send('/auth/login', { name: '虚构访客', password: 'Fictional-wrong-password' });
    await s.gate.reached(before + 1);
    const busy = await s.h.send('/auth/setup', testAdmin);
    assert.equal(busy.status, 429);
    assert.equal((await answerOf(busy)).code, serverBusy.code);
    assert.equal(busy.headers.get('set-cookie'), null, '没发会话');
    assert.equal(s.accounts(), 0, '没建账号');
    s.gate.release();
    assert.equal((await other).status, 401);
    const again = await s.h.send('/auth/setup', testAdmin);
    assert.equal(again.status, 200);
    assert.equal(s.accounts(), 1);
    const state = z.record(z.string(), z.unknown()).parse(await (await s.h.send('/auth/state', undefined, cookieOf(again))).json());
    assert.equal(stateActor(state)?.name, testAdmin.name, '建好就登录了');
  } finally {
    await s.close();
  }
});

test('两个建首个管理员的请求同时在算哈希：只建出一个，另一个回 409“管理员已经建立”', async () => {
  const s = await notSetUp();
  try {
    const before = s.gate.calls;
    s.gate.hold(2);
    const both = [
      s.h.send('/auth/setup', testAdmin),
      s.h.send('/auth/setup', { name: '虚构第二管理员', password: 'Fictional-admin-456' }),
    ];
    // 两个都走到算哈希（都过了“还没有管理员”的那道先查）再一起放开；有一个先回了的（先查就拦下）不再等
    await Promise.race([s.gate.reached(before + 2), Promise.any(both)]);
    s.gate.release();
    const answers = await Promise.all(both);
    assert.deepEqual(answers.map((r) => r.status).sort(), [200, 409]);
    const refused = answers.find((r) => r.status === 409);
    assert.ok(refused);
    assert.equal((await answerOf(refused)).message, '管理员已经建立，请登录。');
    assert.equal(s.accounts(), 1, '只建出一个账号');
  } finally {
    await s.close();
  }
});
