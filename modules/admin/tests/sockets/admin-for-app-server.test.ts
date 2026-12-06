// 插座 adminForApp（服务端，插座在 modules/admin/server/sockets/admin-for-app.ts）：只经 modules/admin/server/index.ts 拿插座值。
// 数据管理的地址挂在 /api/management 下：不是本机管理员回 403；没给识别导入总入口时识别文件的地址回 503。只用内存库和虚构账号。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store, localAdministratorActor } from '../../../core/server/index.js';
import { adminForApp } from '../../server/index.js';
import { fixedAuth, mountRouter } from '../../../../tests/support/http-fixture.js';
import { pageActor } from '../../../../tests/support/actor-fixture.js';

const staff = pageActor({ id: 'admin-staff', name: '虚构业务员', permissions: ['business:edit'], role: 'admin' });
const local = () =>
  localAdministratorActor(pageActor({ id: 'admin-local', name: '虚构老板', permissions: ['business:edit'], role: 'super_admin' }));

test('数据管理的地址：不是本机管理员回 403，没给识别导入时识别文件的地址回 503', async () => {
  const store = new Store(':memory:');
  const asStaff = await mountRouter('/api/management', adminForApp.router(store, fixedAuth(staff)));
  const asLocal = await mountRouter('/api/management', adminForApp.router(store, fixedAuth(local())));
  try {
    assert.equal((await fetch(asStaff.api + '/management/workspaces')).status, 403);
    assert.equal((await fetch(asLocal.api + '/management/workspaces')).status, 503);
  } finally {
    await Promise.all([asStaff.close(), asLocal.close()]);
    store.close();
  }
});
