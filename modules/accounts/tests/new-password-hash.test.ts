// 算新密码的哈希只有一条路（AuthManager.hashNewPassword，和核对密码排同一道闸）：建号、管理员发临时密码、批准忘记密码、
// 申请账号、改密码都经它；算的空当里账号、会话、申请变了，算完按现在的样子再判，不写旧的。虚构账号，算哈希换成能卡住的。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { Store, count, one } from '../../core/server/index.js';
import { AuthManager } from '../server/index.js';
import { HashQueue } from '../server/hash-queue.js';
import { hashGate } from './hash-gate.js';
import { startHttp, userList } from '../../../tests/support/http-fixture.js';

const pass = 'Fictional-staff-123';
const temporarySchema = z.looseObject({ temporaryPassword: z.string() });
const requestsSchema = z.looseObject({ requests: z.array(z.object({ id: z.string(), name: z.string(), kind: z.string() })) });
const messageSchema = z.looseObject({ message: z.string() });
const passwordRow = z.object({ password_hash: z.string() });

/** 起服务（算哈希能卡住），管理员进超级管理员模式 */
async function withGate() {
  const gate = hashGate(),
    store = new Store(':memory:'),
    h = await startHttp(store, { auth: new AuthManager(':memory:', Date.now, { hashes: new HashQueue(gate.hash) }) });
  await h.enterSuperMode();
  const create = async (name: string) => {
    const r = await h.send('/auth/users', { name, password: pass, level: 'staff' }, h.cookie);
    assert.equal(r.status, 201, '建号 ' + name);
    const found = userList(z.record(z.string(), z.unknown()).parse(await r.json())).find((u) => u.name === name);
    assert.ok(found);
    return found.id;
  };
  const storedHash = (name: string) =>
    one(h.auth.db, passwordRow, 'SELECT password_hash FROM users WHERE name=?', name)?.password_hash;
  /**
   * 发出请求，等它走到第 nth 次算哈希停住；它不经那道闸（直接回来了）就让测试失败，不会一直等。
   * 返回还没回来的请求（包一层，免得 await 这里就等它回来），release 后再 await
   */
  async function parked(nth: number, send: () => Promise<Response>) {
    const before = gate.calls;
    if (nth === 1) gate.hold(1);
    const pending = send();
    if (nth === 2) {
      // 第一次（核对当前密码）照常算，它一进来就把下一次卡住
      await gate.reached(before + 1);
      gate.hold(1);
    }
    const first = await Promise.race([gate.reached(before + nth).then(() => 'parked'), pending.then(() => 'answered')]);
    assert.equal(first, 'parked', '算新密码的哈希经那道闸');
    return { pending };
  }
  return {
    gate,
    h,
    create,
    storedHash,
    parked,
    async close() {
      gate.release();
      await h.close();
      store.close();
    },
  };
}

test('建号、发临时密码、批准忘记密码、申请账号、改密码，算新密码的哈希都经那道闸', async () => {
  const s = await withGate();
  try {
    const { gate, h } = s;
    let before = gate.calls;
    const id = await s.create('虚构员工');
    assert.equal(gate.calls, before + 1, '建号');
    before = gate.calls;
    const reset = await h.send('/auth/users/' + id + '/password', {}, h.cookie);
    assert.equal(reset.status, 200);
    const temporary = temporarySchema.parse(await reset.json()).temporaryPassword;
    assert.equal(gate.calls, before + 1, '管理员发临时密码');
    const staff = await h.login('虚构员工', temporary);
    before = gate.calls;
    assert.equal((await h.send('/auth/password', { current: temporary, password: pass }, staff)).status, 200);
    assert.equal(gate.calls, before + 2, '改密码：核对当前密码一次、算新密码一次');
    before = gate.calls;
    assert.equal((await h.send('/auth/apply', { name: '虚构申请人', password: 'Fictional-applicant-1' })).status, 202);
    assert.equal(gate.calls, before + 1, '申请账号');
    assert.equal((await h.send('/auth/forgot', { name: '虚构员工' })).status, 202);
    const requests = requestsSchema.parse(await (await h.send('/auth/requests', undefined, h.cookie)).json()).requests;
    const forgot = requests.find((r) => r.kind === 'reset');
    assert.ok(forgot);
    before = gate.calls;
    assert.equal((await h.send('/auth/requests/' + forgot.id + '/approve', {}, h.cookie)).status, 200);
    assert.equal(gate.calls, before + 1, '批准忘记密码');
  } finally {
    await s.close();
  }
});

test('改密码算新哈希的空当里会话被撤了（账号被停用）：按没登录回 401，密码不改', async () => {
  const s = await withGate();
  try {
    const { h } = s;
    const id = await s.create('虚构员工');
    const staff = await h.login('虚构员工', pass),
      stored = s.storedHash('虚构员工');
    const { pending } = await s.parked(2, () => h.send('/auth/password', { current: pass, password: 'Fictional-new-456' }, staff));
    assert.equal((await h.send('/auth/users/' + id, { disabled: true }, h.cookie, { method: 'PUT' })).status, 200);
    s.gate.release();
    assert.equal((await pending).status, 401);
    assert.equal(s.storedHash('虚构员工'), stored, '密码没改');
  } finally {
    await s.close();
  }
});

test('建号算哈希的空当里同名账号已经建了：回 409，只有一个', async () => {
  const s = await withGate();
  try {
    const { h } = s;
    const { pending } = await s.parked(1, () => h.send('/auth/users', { name: '虚构员工', password: pass, level: 'staff' }, h.cookie));
    await s.create('虚构员工');
    s.gate.release();
    const late = await pending;
    assert.equal(late.status, 409);
    assert.equal(messageSchema.parse(await late.json()).message, '用户名已存在。');
    assert.equal(count(h.auth.db, "SELECT COUNT(*) FROM users WHERE name='虚构员工'"), 1);
  } finally {
    await s.close();
  }
});

test('管理员发临时密码算哈希的空当里账号被删了：回 404，不留临时密码', async () => {
  const s = await withGate();
  try {
    const { h } = s;
    const id = await s.create('虚构员工');
    const { pending } = await s.parked(1, () => h.send('/auth/users/' + id + '/password', {}, h.cookie));
    assert.equal((await h.send('/auth/users/' + id, { password: 'Fictional-admin-123' }, h.cookie, { method: 'DELETE' })).status, 200);
    s.gate.release();
    const late = await pending;
    assert.equal(late.status, 404);
    assert.equal(messageSchema.parse(await late.json()).message, '账号不存在。');
  } finally {
    await s.close();
  }
});

test('申请账号算哈希的空当里同名申请已在排队：照回同一句，不另收一条、不覆盖先来的密码', async () => {
  const s = await withGate();
  try {
    const { h } = s;
    const apply = (password: string) => h.send('/auth/apply', { name: '虚构申请人', password });
    const { pending } = await s.parked(1, () => apply('Fictional-late-123'));
    assert.equal((await apply('Fictional-first-123')).status, 202);
    const first = one(h.auth.db, passwordRow, "SELECT password_hash FROM account_requests WHERE name='虚构申请人'");
    s.gate.release();
    assert.equal((await pending).status, 202);
    assert.equal(count(h.auth.db, "SELECT COUNT(*) FROM account_requests WHERE name='虚构申请人'"), 1);
    assert.deepEqual(
      one(h.auth.db, passwordRow, "SELECT password_hash FROM account_requests WHERE name='虚构申请人'"),
      first,
      '先来的那条原样',
    );
  } finally {
    await s.close();
  }
});
