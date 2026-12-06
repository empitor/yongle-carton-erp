// 插座 accountsForApp（服务端，插座在 modules/accounts/server/sockets/accounts-for-app.ts）：只经 modules/accounts/server/index.ts 拿插座值。
// 账号库的默认位置、打开账号库建登录管理（库建在给的位置、交出 /api/auth 的地址）、读登录记录只给超级管理员。
// 账号库放临时目录或内存；测试进程的 DB_PATH 指向临时目录。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { accountsForApp } from '../../server/index.js';
import { actor, superActor } from '../../../../tests/support/actor-fixture.js';
import { mountRouter } from '../../../../tests/support/http-fixture.js';

test('账号库默认在业务库目录的 security/users.sqlite；打开时建在给的位置，交出的登录管理能挂 /api/auth', async () => {
  assert.ok(accountsForApp.defaultPath().endsWith(join('security', 'users.sqlite')));
  const dir = mkdtempSync(join(tmpdir(), 'erp-accounts-'));
  const auth = accountsForApp.open(join(dir, 'users.sqlite'), { localAdministration: true });
  const served = await mountRouter('/api/auth', auth.router());
  try {
    assert.ok(existsSync(join(dir, 'users.sqlite')));
    // 还没有账号：登录状态说要先建第一个管理员
    const state = await fetch(served.api + '/auth/state');
    assert.equal(state.status, 200);
  } finally {
    await served.close();
    auth.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('登录记录只给超级管理员；新库没有记录', () => {
  const auth = accountsForApp.open(':memory:');
  try {
    assert.throws(() => accountsForApp.loginRecords(auth, actor, {}), (e: unknown) => e instanceof Error && 'status' in e && e.status === 403);
    assert.deepEqual(accountsForApp.loginRecords(auth, superActor(), { limit: 10 }), { total: 0, more: false, items: [] });
  } finally {
    auth.close();
  }
});
