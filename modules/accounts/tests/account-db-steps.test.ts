// 账号库的升级步骤：第 2 步去掉没人检查的 import:restore 权限，账号照常读出；新建的库直接是第 2 版。虚构账号，临时目录。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AuthManager } from '../server/index.js';
import { configWorkspace, quietLog, runSql, tableRows, userVersion } from '../../../tests/support/config-db-fixture.js';

/** 账号库第 1 版（基线）的结构快照 */
const BASELINE = 'tests/fixtures/config-db/accounts-v1.sql';

test('第 1 版账号库里带 import:restore 的账号：打开就升到第 2 版，权限里去掉它、别的权限原样，账号照常读出', (t) => {
  quietLog(t);
  const f = configWorkspace();
  try {
    runSql(f.file, readFileSync(BASELINE, 'utf8'));
    runSql(
      f.file,
      `INSERT INTO users(id,name,salt,password_hash,permissions,role) VALUES
         ('u1','虚构管理员','虚构盐','虚构哈希','["business:edit","import:execute","import:restore"]','super_admin'),
         ('u2','虚构业务员','虚构盐','虚构哈希','["business:edit","import:execute"]','admin'),
         ('u3','虚构出纳','虚构盐','虚构哈希','["finance:view","finance:cash"]','admin');`,
    );
    const auth = new AuthManager(f.file);
    try {
      assert.equal(userVersion(f.file), 2);
      assert.deepEqual(
        tableRows(f.file, 'users').map((u) => [u.id, u.permissions]),
        [
          ['u1', '["business:edit","import:execute"]'],
          ['u2', '["business:edit","import:execute"]'],
          ['u3', '["finance:view","finance:cash"]'],
        ],
      );
      assert.deepEqual(Object.fromEntries(auth.listAccounts().map((u) => [u.name, u.level])), {
        虚构管理员: 'admin',
        虚构业务员: 'staff',
        虚构出纳: 'cashier',
      });
    } finally {
      auth.close();
    }
  } finally {
    f.done();
  }
});

test('新建的账号库直接是第 2 版', () => {
  const f = configWorkspace();
  try {
    new AuthManager(f.file).close();
    assert.equal(userVersion(f.file), 2);
  } finally {
    f.done();
  }
});
