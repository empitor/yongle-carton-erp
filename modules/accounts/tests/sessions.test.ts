// 登录会话（sessions.ts）：到点即过期（本机模式和部署模式一样）；部署模式存令牌哈希、认得别的进程撤掉的；
// 本机模式只在内存；超级管理员模式只记在一个会话上。虚构账号。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { Store, count, many, openVersionedSqlite } from '../../core/server/index.js';
import { HOUR_MS } from '../../core/shared/index.js';
import { AuthManager } from '../server/index.js';
import { sessionKey, Sessions } from '../server/sessions.js';
import { accountDatabase } from '../schema/config.js';
import { rows } from '../schema/rows.js';
import { cookieOf, startHttp, startProxied, stateActor, testAdmin } from '../../../tests/support/http-fixture.js';

/** 会话管多久：建首个管理员开的会话照平常时长 */
const LIFETIME = 8 * HOUR_MS;
const stateOf = (value: unknown) => stateActor(z.record(z.string(), z.unknown()).parse(value))?.name;
const NOW = 1_800_000_000_000;

/** 临时目录里的账号库，开两个连接当两个进程；库里有一个虚构账号 u1。sessions() 在某个连接上开会话表，close() 一起关 */
function accountFile() {
  const dir = mkdtempSync(join(tmpdir(), 'erp-sessions-')),
    file = join(dir, 'users.sqlite');
  const here = openVersionedSqlite(file, accountDatabase);
  here
    .prepare("INSERT INTO users(id,name,salt,password_hash,permissions,role) VALUES('u1','虚构员工','fictional-salt','fictional-hash','[]','admin')")
    .run();
  const there = openVersionedSqlite(file, accountDatabase);
  const opened: Sessions[] = [];
  return {
    here,
    there,
    sessions(db: DatabaseSync, persist: boolean) {
      const made = new Sessions(db, () => NOW, persist);
      opened.push(made);
      return made;
    },
    stored: () => many(here, rows.auth_sessions.pick({ token_hash: true }), 'SELECT token_hash FROM auth_sessions').map((r) => r.token_hash),
    close() {
      for (const made of opened) made.close();
      here.close();
      there.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    },
  };
}

test('部署模式：库里只存令牌的哈希；另一个进程退出、作废了的会话，这边下一次读就不认', () => {
  const f = accountFile();
  try {
    const here = f.sessions(f.here, true),
      there = f.sessions(f.there, true);
    const token = here.open('u1', HOUR_MS),
      key = sessionKey(token);
    assert.deepEqual(f.stored(), [key], '库里是哈希，不是令牌原文');
    assert.equal(there.read(key)?.userId, 'u1', '另一个进程按库认回来');
    there.end(key);
    assert.equal(here.read(key), undefined, '那边退出了，这边不认');
    const dropped = sessionKey(here.open('u1', HOUR_MS)),
      kept = sessionKey(here.open('u1', HOUR_MS));
    // 服务器上命令行找回密码是本机模式开的账号库，也要让部署进程里的旧令牌失效
    f.sessions(f.there, false).revoke('u1', kept);
    assert.equal(here.read(dropped), undefined, '命令行作废了，这边不认');
    assert.equal(here.read(kept)?.userId, 'u1', '留下的那个照常');
  } finally {
    f.close();
  }
});

test('本机模式：会话只在内存里，不写账号库；退出后读不到', () => {
  const f = accountFile();
  try {
    const sessions = f.sessions(f.here, false),
      key = sessionKey(sessions.open('u1', HOUR_MS));
    assert.equal(sessions.read(key)?.userId, 'u1');
    assert.equal(count(f.here, 'SELECT COUNT(*) FROM auth_sessions'), 0, '账号库里没有');
    sessions.end(key);
    assert.equal(sessions.read(key), undefined);
  } finally {
    f.close();
  }
});

test('超级管理员模式只记在进模式的那个会话上；会话退出了再进返回 false', () => {
  const f = accountFile();
  try {
    const sessions = f.sessions(f.here, true),
      mine = sessionKey(sessions.open('u1', HOUR_MS)),
      other = sessionKey(sessions.open('u1', HOUR_MS));
    assert.equal(sessions.superMode(mine, NOW + HOUR_MS), true);
    assert.equal(sessions.read(mine)?.superUntil, NOW + HOUR_MS);
    assert.equal(sessions.read(other)?.superUntil, undefined, '同一账号别的会话不跟着进');
    sessions.end(mine);
    assert.equal(sessions.superMode(mine, NOW + HOUR_MS), false);
  } finally {
    f.close();
  }
});

test('本机模式的会话正好到点就失效，差一毫秒还在', async () => {
  const clock = { now: Date.now() },
    openedAt = clock.now,
    store = new Store(':memory:'),
    h = await startHttp(store, { auth: new AuthManager(':memory:', () => clock.now) });
  const signedInAs = async () => stateOf(await (await h.send('/auth/state', undefined, h.cookie)).json());
  try {
    clock.now = openedAt + LIFETIME - 1;
    assert.equal(await signedInAs(), testAdmin.name, '差一毫秒还在');
    clock.now = openedAt + LIFETIME;
    assert.equal(await signedInAs(), undefined, '到点就失效');
  } finally {
    await h.close();
    store.close();
  }
});

test('部署模式的会话正好到点就失效，差一毫秒还在', async () => {
  const clock = { now: Date.now() },
    openedAt = clock.now,
    store = new Store(':memory:'),
    p = await startProxied(store, {}, {
      makeAuth: (deployment) => new AuthManager(':memory:', () => clock.now, { deployment, localAdministration: true }),
    });
  try {
    const setup = await p.call(p.localPort, '/auth/setup', { body: testAdmin });
    assert.equal(setup.code, 200);
    const cookie = cookieOf(setup);
    const signedInAs = async () => stateOf((await p.call(p.localPort, '/auth/state', { cookie })).value);
    clock.now = openedAt + LIFETIME - 1;
    assert.equal(await signedInAs(), testAdmin.name, '差一毫秒还在');
    clock.now = openedAt + LIFETIME;
    assert.equal(await signedInAs(), undefined, '到点就失效');
  } finally {
    await p.close();
    store.close();
  }
});
