// 账号级别和存储权限的校验（modules/accounts/server/account-db.ts 的 levelGrant、accountPermissions）：
// 五种级别建号后读出来的账号和前端/服务端判断一致；库里或登录状态里不在权限名单的权限名报错。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canEnterSuperMode, StoredDataError } from '../../core/server/index.js';
import { accountLevels, financeViewer, superAdminAccount, type AccountLevel } from '../../core/shared/index.js';
import { canViewFinance } from '../../core/web/index.js';
import { accountPermissions, levelGrant } from '../server/account-db.js';
import { accountsWebForApp } from '../web/index.js';
import { grant, pageActor } from '../../../tests/support/actor-fixture.js';

test('能进财务页（financeViewer）、是不是管理员（superAdminAccount）：五种级别建号后读出来的账号各对得上，前端和服务端进模式用的是同一条', () => {
  const stored = (level: AccountLevel) => {
    const { role, permissions } = levelGrant[level];
    return { role, permissions: accountPermissions(role, JSON.stringify(permissions)) };
  };
  assert.deepEqual(accountLevels.filter((l) => financeViewer(stored(l))), ['admin', 'finance', 'cashier']);
  assert.deepEqual(accountLevels.filter((l) => superAdminAccount(stored(l))), ['admin']);
  for (const l of accountLevels) {
    const actor = pageActor({ id: 'fictional-' + l, name: '虚构' + l, ...stored(l) });
    assert.equal(canViewFinance({ actor }), financeViewer(actor), l + '：前端看财务转调同一条');
    assert.equal(canEnterSuperMode(actor), superAdminAccount(actor), l + '：服务端能不能进模式就是管理员判断');
  }
  for (const nobody of [null, undefined, { role: 'admin', permissions: grant() }]) {
    assert.equal(financeViewer(nobody), false);
    assert.equal(superAdminAccount(nobody), false);
  }
  assert.equal(canViewFinance(null), false, '还没读到登录状态算不能');
});

test('库里和登录状态里的权限名不在名单里：读出时报错，不悄悄当没有', () => {
  assert.throws(() => accountPermissions('admin', '["business:eidt"]'), StoredDataError);
  assert.deepEqual(accountPermissions('admin', '["business:edit"]'), ['business:edit']);
  const state = { configured: true, csrf: 'fictional', actor: { id: 'u', name: '虚构', permissions: ['business:eidt'] } };
  assert.equal(accountsWebForApp.session.parse(state), null);
});
