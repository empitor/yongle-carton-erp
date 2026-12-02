// 管理员删除账号（DELETE /auth/users/:id）：删了立即下线、不能再登录，已停用的也能删，删不了自己，
// 要超级管理员模式，不是本机管理员（从域名访问）还要再输本人密码、本机管理员不用，同名的忘记密码申请一起清，
// 同名能重新建号，登录记录写明删了谁，部署模式库里的会话一起清。虚构账号。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { Store, count } from '../../modules/core/server/index.js';
import { AuthManager, readLoginRecords } from '../../modules/accounts/server/index.js';
import { HashQueue } from '../../modules/accounts/server/hash-queue.js';
import { hashGate } from '../../modules/accounts/tests/hash-gate.js';
import { superActor } from '../support/actor-fixture.js';
import { cookieOf, startHttp, startProxied, testAdmin, userList } from '../support/http-fixture.js';

const pass = 'Fictional-staff-123';

const accountsSchema = z.object({
  users: z.array(z.object({ id: z.string(), name: z.string(), disabled: z.boolean() })),
  requests: z.array(z.object({ name: z.string(), kind: z.string() })),
});
const refusal = z.object({ message: z.string(), code: z.string().optional() });
/** 回答里的账号列表 */
const usersOf = async (r: Response) => userList(z.record(z.string(), z.unknown()).parse(await r.json()));
/** 列表里按名字找编号，没有就让测试失败 */
function idIn(users: { id: string; name: string }[], name: string) {
  const found = users.find((u) => u.name === name);
  assert.ok(found, '账号列表里有 ' + name);
  return found.id;
}

/**
 * 起服务、管理员进超级管理员模式；建号、删号、读列表都走页面同一套接口。
 * 这里的管理员不是本机管理员（和从域名访问一样）：删号默认带上本人密码，password 传 null 不带。auth 不给就用内存账号库
 */
async function withAdmin(auth?: AuthManager) {
  const store = new Store(':memory:'),
    h = await startHttp(store, auth ? { auth } : {});
  await h.enterSuperMode();
  const create = async (name: string, level = 'staff') => {
    const r = await h.send('/auth/users', { name, password: pass, level }, h.cookie);
    assert.equal(r.status, 201, '建号 ' + name);
    return idIn(await usersOf(r), name);
  };
  const remove = (id: string, cookie = h.cookie, password: string | null = testAdmin.password) =>
    h.send('/auth/users/' + id, password === null ? {} : { password }, cookie, { method: 'DELETE' });
  const list = async (cookie = h.cookie) => usersOf(await h.send('/auth/users', undefined, cookie));
  const names = async () => (await list()).map((u) => u.name);
  return {
    h,
    create,
    remove,
    list,
    names,
    async close() {
      await h.close();
      store.close();
    },
  };
}

/** 算哈希能卡住（hash-gate）的服务，再建第二个管理员、他也进超级管理员模式：造“验本人密码的空当”里别人动了账号 */
async function withGate() {
  const gate = hashGate(),
    s = await withAdmin(new AuthManager(':memory:', Date.now, { hashes: new HashQueue(gate.hash) }));
  await s.create('虚构第二管理员', 'admin');
  const second = await s.h.login('虚构第二管理员', pass);
  await s.h.enterSuperMode(second, pass);
  return {
    ...s,
    gate,
    second,
    /** 管理员删 id，卡在算哈希那一步；pending 是还没回来的请求（包一层，免得 await 这里就等它回来） */
    async parkedRemove(id: string) {
      const before = gate.calls;
      gate.hold(1);
      const pending = s.remove(id);
      await gate.reached(before + 1);
      return { pending };
    },
    async close() {
      gate.release();
      await s.close();
    },
  };
}

test('删除账号：回最新的两张表，列表里没有了；对方已登录的会话立即失效，也不能再登录', async () => {
  const s = await withAdmin();
  try {
    const id = await s.create('虚构员工');
    const staff = await s.h.login('虚构员工', pass);
    assert.equal((await s.h.send('/orders', undefined, staff)).status, 200, '删之前能用');
    const r = await s.remove(id);
    assert.equal(r.status, 200);
    const body = accountsSchema.parse(await r.json());
    assert.ok(!body.users.some((u) => u.name === '虚构员工'), '回答里的账号列表没有它');
    assert.ok(!(await s.names()).includes('虚构员工'), '重新读列表也没有');
    assert.equal((await s.h.send('/orders', undefined, staff)).status, 401, '已登录的会话失效');
    assert.equal((await s.h.send('/auth/login', { name: '虚构员工', password: pass })).status, 401, '不能再登录');
  } finally {
    await s.close();
  }
});

test('已停用的账号不用先启用，直接能删', async () => {
  const s = await withAdmin();
  try {
    const id = await s.create('虚构停用员工');
    assert.equal((await s.h.send('/auth/users/' + id, { disabled: true }, s.h.cookie, { method: 'PUT' })).status, 200);
    assert.equal((await s.remove(id)).status, 200);
    assert.ok(!(await s.names()).includes('虚构停用员工'));
  } finally {
    await s.close();
  }
});

test('不能删除自己的账号：回 409，账号还在；不带密码也先回这一句（先查是不是自己，再验密码）', async () => {
  const s = await withAdmin();
  try {
    const self = idIn(await s.list(), testAdmin.name);
    const r = await s.remove(self);
    assert.equal(r.status, 409);
    assert.equal(refusal.parse(await r.json()).message, '不能删除自己的账号。');
    const bare = await s.remove(self, s.h.cookie, null);
    assert.equal(bare.status, 409);
    assert.equal(refusal.parse(await bare.json()).message, '不能删除自己的账号。');
    assert.ok((await s.names()).includes(testAdmin.name));
  } finally {
    await s.close();
  }
});

test('没进超级管理员模式的管理员回 403 super-mode，普通账号回 403 permission，账号都还在', async () => {
  const s = await withAdmin();
  try {
    const id = await s.create('虚构员工');
    await s.create('虚构业务员');
    const outOfMode = await s.h.login(testAdmin.name, testAdmin.password);
    const denied = await s.remove(id, outOfMode);
    assert.equal(denied.status, 403);
    assert.equal(refusal.parse(await denied.json()).code, 'super-mode');
    const clerk = await s.remove(id, await s.h.login('虚构业务员', pass));
    assert.equal(clerk.status, 403);
    assert.equal(refusal.parse(await clerk.json()).code, 'permission');
    assert.ok((await s.names()).includes('虚构员工'));
  } finally {
    await s.close();
  }
});

test('账号不存在回 404 not-found“账号不存在。”；不带密码也先回这一句（先查账号在不在，再验密码）', async () => {
  const s = await withAdmin();
  try {
    const missing = '00000000-0000-4000-8000-000000000000';
    const r = await s.remove(missing);
    assert.equal(r.status, 404);
    assert.deepEqual(refusal.parse(await r.json()), { message: '账号不存在。', code: 'not-found' });
    const bare = await s.remove(missing, s.h.cookie, null);
    assert.equal(bare.status, 404);
    assert.deepEqual(refusal.parse(await bare.json()), { message: '账号不存在。', code: 'not-found' });
  } finally {
    await s.close();
  }
});

test('从域名访问、已进超级管理员模式：不带密码、密码不对都被拒，账号和对方的会话都还在；密码对了才删掉', async () => {
  const s = await withAdmin();
  try {
    const id = await s.create('虚构员工');
    const staff = await s.h.login('虚构员工', pass);
    const stillThere = async (why: string) => {
      assert.ok((await s.names()).includes('虚构员工'), why + '：账号还在');
      assert.equal((await s.h.send('/orders', undefined, staff)).status, 200, why + '：对方的会话还在');
    };
    const bare = await s.remove(id, s.h.cookie, null);
    assert.equal(bare.status, 400);
    assert.equal(refusal.parse(await bare.json()).message, '请输入当前账号密码。');
    await stillThere('不带密码');
    const wrong = await s.remove(id, s.h.cookie, 'Fictional-wrong-123');
    assert.equal(wrong.status, 401);
    assert.equal(refusal.parse(await wrong.json()).message, '当前账号密码不正确。');
    await stillThere('密码不对');
    assert.equal((await s.remove(id)).status, 200);
    assert.ok(!(await s.names()).includes('虚构员工'), '密码对了才删掉');
  } finally {
    await s.close();
  }
});

test('验本人密码的空当里做事的人被降成业务人员：这次删除不执行，回 403，账号还在', async () => {
  const s = await withGate();
  try {
    const id = await s.create('虚构员工');
    const admin = idIn(await s.list(), testAdmin.name);
    const { pending } = await s.parkedRemove(id);
    assert.equal((await s.h.send('/auth/users/' + admin, { level: 'staff' }, s.second, { method: 'PUT' })).status, 200);
    s.gate.release();
    const r = await pending;
    assert.equal(r.status, 403);
    assert.equal(refusal.parse(await r.json()).code, 'permission');
    assert.ok((await s.list(s.second)).some((u) => u.name === '虚构员工'), '账号还在');
  } finally {
    await s.close();
  }
});

test('验本人密码的空当里另一个管理员已经删了这个账号：回 404“账号不存在。”，只记一条“删除账号”', async () => {
  const s = await withGate();
  try {
    const id = await s.create('虚构员工');
    const { pending } = await s.parkedRemove(id);
    assert.equal((await s.remove(id, s.second, pass)).status, 200, '另一个管理员先删掉');
    s.gate.release();
    const r = await pending;
    assert.equal(r.status, 404);
    assert.deepEqual(refusal.parse(await r.json()), { message: '账号不存在。', code: 'not-found' });
    assert.equal(readLoginRecords(s.h.auth.db, superActor(), { event: '删除账号' }).total, 1);
  } finally {
    await s.close();
  }
});

test('不带页面凭证回 403，账号还在', async () => {
  const s = await withAdmin();
  try {
    const id = await s.create('虚构员工');
    const r = await s.h.send('/auth/users/' + id, {}, s.h.cookie, { method: 'DELETE', csrf: null });
    assert.equal(r.status, 403);
    assert.ok((await s.names()).includes('虚构员工'));
  } finally {
    await s.close();
  }
});

test('删了以后同名能重新建号，编号是新的', async () => {
  const s = await withAdmin();
  try {
    const old = await s.create('虚构员工');
    assert.equal((await s.remove(old)).status, 200);
    const again = await s.create('虚构员工');
    assert.notEqual(again, old);
  } finally {
    await s.close();
  }
});

test('同名的忘记密码申请随账号一起清掉，别人的申请不动', async () => {
  const s = await withAdmin();
  try {
    const id = await s.create('虚构员工');
    await s.create('虚构仓管');
    for (const name of ['虚构员工', '虚构仓管']) assert.equal((await s.h.send('/auth/forgot', { name })).status, 202);
    const body = accountsSchema.parse(await (await s.remove(id)).json());
    assert.deepEqual(body.requests.map((r) => r.name), ['虚构仓管']);
  } finally {
    await s.close();
  }
});

test('登录记录里有“删除账号”，对象是被删的名字（名字里带冒号也完整）', async () => {
  const s = await withAdmin();
  try {
    const id = await s.create('虚构:临时工');
    assert.equal((await s.remove(id)).status, 200);
    const records = readLoginRecords(s.h.auth.db, superActor(), { event: '删除账号' });
    assert.equal(records.total, 1);
    assert.deepEqual(records.items.map((i) => [i.account, i.event, i.target]), [[testAdmin.name, '删除账号', '虚构:临时工']]);
  } finally {
    await s.close();
  }
});

test('被删账号以前的登录记录：对象显示“已删除的账号”，删除那条的对象是他的名字', async () => {
  const s = await withAdmin();
  try {
    const id = await s.create('虚构员工');
    assert.equal((await s.remove(id)).status, 200);
    const targets = (event: string) =>
      readLoginRecords(s.h.auth.db, superActor(), { event }).items.map((i) => [i.event, i.target]);
    assert.deepEqual(targets('建账号'), [['建账号', '已删除的账号']]);
    assert.deepEqual(targets('删除账号'), [['删除账号', '虚构员工']]);
  } finally {
    await s.close();
  }
});

test('管理员删另一个管理员：被删的下线，做事的人还能管账号，库里仍有可用的管理员', async () => {
  const s = await withAdmin();
  try {
    await s.create('虚构第二管理员', 'admin');
    const second = await s.h.login('虚构第二管理员', pass);
    await s.h.enterSuperMode(second, pass);
    assert.equal((await s.remove(idIn(await s.list(second), testAdmin.name), second, pass)).status, 200);
    assert.equal((await s.h.send('/auth/users', undefined, s.h.cookie)).status, 401, '被删的管理员下线');
    assert.equal((await s.h.send('/auth/users', undefined, second)).status, 200, '做事的管理员照常');
    assert.equal(s.h.auth.activeAdmins(), 1);
  } finally {
    await s.close();
  }
});

test('部署模式：账号库里存着的会话先清掉再删账号（会话表指向账号），删完从域名进来的会话失效', async () => {
  const store = new Store(':memory:'),
    p = await startProxied(store);
  try {
    const setup = await p.call(p.localPort, '/auth/setup', { body: testAdmin });
    assert.equal(setup.code, 200);
    const local = cookieOf(setup);
    const made = await p.call(p.localPort, '/auth/users', { cookie: local, body: { name: '虚构员工', password: pass, level: 'staff' } });
    const id = idIn(userList(made.value), '虚构员工');
    const staff = cookieOf(await p.call(p.proxyPort, '/auth/login', { headers: p.remote, body: { name: '虚构员工', password: pass } }));
    const stored = () => count(p.auth.db, 'SELECT COUNT(*) FROM auth_sessions WHERE user_id=?', id);
    assert.equal(stored(), 1, '库里存着会话');
    // 本机入口登录的是本机管理员：不带本人密码直接删
    const state = await p.call(p.localPort, '/auth/state', { cookie: local });
    assert.equal(z.object({ actor: z.object({ localAdministrator: z.boolean() }) }).parse(state.value).actor.localAdministrator, true);
    const removed = await p.call(p.localPort, '/auth/users/' + id, { cookie: local, body: {}, method: 'DELETE' });
    assert.equal(removed.code, 200, '本机管理员不带密码也能删：' + removed.text);
    assert.equal(stored(), 0);
    assert.equal((await p.call(p.proxyPort, '/auth/state', { headers: p.remote, cookie: staff })).value.actor, null);
  } finally {
    await p.close();
    store.close();
  }
});

test('删除中途出错整段撤回：回出错，账号、库里的会话、同名的忘记密码申请都还在', async () => {
  const store = new Store(':memory:'),
    p = await startProxied(store);
  try {
    const setup = await p.call(p.localPort, '/auth/setup', { body: testAdmin });
    assert.equal(setup.code, 200);
    const local = cookieOf(setup);
    const made = await p.call(p.localPort, '/auth/users', { cookie: local, body: { name: '虚构员工', password: pass, level: 'staff' } });
    const id = idIn(userList(made.value), '虚构员工');
    const staff = cookieOf(await p.call(p.proxyPort, '/auth/login', { headers: p.remote, body: { name: '虚构员工', password: pass } }));
    assert.equal((await p.call(p.localPort, '/auth/forgot', { body: { name: '虚构员工' } })).code, 202);
    // 只拦“删除账号”这条事件：删除的最后一步（记事件）报错，前面清会话、清申请、删账号都要撤回
    p.auth.db.exec(
      "CREATE TRIGGER fail_account_deleted BEFORE INSERT ON auth_events WHEN NEW.action LIKE 'account-deleted:%' " +
        "BEGIN SELECT RAISE(ABORT, '虚构的记事件失败'); END",
    );
    const removed = await p.call(p.localPort, '/auth/users/' + id, { cookie: local, body: {}, method: 'DELETE' });
    assert.equal(removed.code, 500, '回的是出错：' + removed.text);
    assert.equal(count(p.auth.db, 'SELECT COUNT(*) FROM users WHERE id=?', id), 1, '账号还在');
    assert.equal(count(p.auth.db, 'SELECT COUNT(*) FROM auth_sessions WHERE user_id=?', id), 1, '库里的会话还在');
    assert.equal(count(p.auth.db, "SELECT COUNT(*) FROM account_requests WHERE kind='reset' AND name=?", '虚构员工'), 1, '申请还在');
    assert.notEqual((await p.call(p.proxyPort, '/auth/state', { headers: p.remote, cookie: staff })).value.actor, null, '从域名进来的会话照常');
  } finally {
    await p.close();
    store.close();
  }
});
