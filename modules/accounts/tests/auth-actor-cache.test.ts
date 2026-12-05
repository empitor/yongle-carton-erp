// 一个请求认人只查一次会话（AuthManager.sessionActor 按请求记下）：同一段同步执行里关卡、路由、服务各问一次也只读一次；
// 一有等待就重读；本进程里退出、作废会话、进出超级管理员模式、开新会话之后马上重读，不拿旧值。临时目录、虚构账号。
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { IncomingMessage } from 'node:http';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HOUR_MS } from '../../core/shared/index.js';
import { AuthManager } from '../server/index.js';
import { sessionKey } from '../server/sessions.js';

const USER = 'fictional-user';

/** 临时目录里的账号库，一个虚构超级管理员账号；request() 造一个带这个账号会话 Cookie 的原始请求 */
function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'erp-actor-cache-')),
    auth = new AuthManager(join(dir, 'users.sqlite'));
  auth.db
    .prepare("INSERT INTO users(id,name,salt,password_hash,permissions,role) VALUES(?,'虚构管理员','fictional-salt','fictional-hash','[]','super_admin')")
    .run(USER);
  const reads = t.mock.method(auth.sessions, 'read');
  return {
    auth,
    reads: () => reads.mock.callCount(),
    request() {
      const token = auth.sessions.open(USER, HOUR_MS),
        req = new IncomingMessage(new Socket());
      req.headers.cookie = 'erp_session=' + token;
      return { req, key: sessionKey(token) };
    },
    close() {
      auth.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    },
  };
}
const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

test('同一个请求关卡、路由、服务各认一次人，只读一次会话；别的请求各读各的', (t) => {
  const s = setup(t);
  try {
    const { req } = s.request(),
      other = s.request().req;
    assert.equal(s.auth.actor(req)?.id, USER);
    assert.equal(s.auth.signedIn(req).id, USER);
    assert.equal(s.auth.sessionActor(req)?.id, USER);
    assert.equal(s.reads(), 1, '同一个请求只读一次');
    assert.equal(s.auth.actor(other)?.id, USER);
    assert.equal(s.reads(), 2, '另一个请求自己读');
  } finally {
    s.close();
  }
});

test('等过一下（算哈希、调模型的空当）再认人就重读：空当里账号停用了，认不出', async (t) => {
  const s = setup(t);
  try {
    const { req } = s.request();
    assert.equal(s.auth.actor(req)?.id, USER);
    await nextTurn();
    s.auth.db.prepare('UPDATE users SET disabled_at=? WHERE id=?').run(new Date().toISOString(), USER);
    assert.equal(s.auth.actor(req), null);
    assert.equal(s.reads(), 2);
  } finally {
    s.close();
  }
});

test('同一个请求里退出、作废会话之后再认人，不拿旧值', (t) => {
  const s = setup(t);
  try {
    const first = s.request();
    assert.equal(s.auth.actor(first.req)?.id, USER);
    s.auth.sessions.end(first.key);
    assert.equal(s.auth.actor(first.req), null, '退出以后');
    const second = s.request();
    assert.equal(s.auth.actor(second.req)?.id, USER);
    s.auth.sessions.revoke(USER);
    assert.equal(s.auth.actor(second.req), null, '改密码、停用作废以后');
  } finally {
    s.close();
  }
});

test('同一个请求里进出超级管理员模式之后再认人，看到的是新的模式', (t) => {
  const s = setup(t);
  try {
    const { req, key } = s.request();
    assert.equal(s.auth.actor(req)?.superAdminMode, false);
    s.auth.sessions.superMode(key, s.auth.now() + HOUR_MS);
    assert.equal(s.auth.actor(req)?.superAdminMode, true, '进模式以后');
    s.auth.sessions.superMode(key, 0);
    assert.equal(s.auth.actor(req)?.superAdminMode, false, '出模式以后');
  } finally {
    s.close();
  }
});

test('同一个请求里没登录时认过一次，开了新会话再认就重读', (t) => {
  const s = setup(t);
  try {
    const req = new IncomingMessage(new Socket());
    assert.equal(s.auth.actor(req), null);
    const token = s.auth.sessions.open(USER, HOUR_MS);
    req.headers.cookie = 'erp_session=' + token;
    assert.equal(s.auth.actor(req)?.id, USER);
  } finally {
    s.close();
  }
});
