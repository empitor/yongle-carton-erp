// 插座 documentsForApp（服务端，插座在 modules/documents/server/sockets/documents-for-app.ts）：只经 modules/documents/server/index.ts 拿插座值。
// 导出的地址挂在 /api/documents 下（没登录回 401，登录后读模板设置）；查字体在开发机上不报错；清过期导出文件在空库里清 0 份。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { Store } from '../../../core/server/index.js';
import { documentsForApp } from '../../server/index.js';
import { fixedAuth, mountRouter } from '../../../../tests/support/http-fixture.js';
import { pageActor } from '../../../../tests/support/actor-fixture.js';

const staff = pageActor({ id: 'documents-staff', name: '虚构业务员', permissions: ['business:edit'], role: 'admin' });

test('导出的地址：没登录回 401，登录后读模板设置', async () => {
  const store = new Store(':memory:');
  const signedOut = await mountRouter('/api/documents', documentsForApp.router(store));
  const signedIn = await mountRouter('/api/documents', documentsForApp.router(store, fixedAuth(staff)));
  try {
    assert.equal((await fetch(signedOut.api + '/documents/templates')).status, 401);
    const answer = await fetch(signedIn.api + '/documents/templates');
    assert.equal(answer.status, 200);
    assert.ok(z.record(z.string(), z.unknown()).safeParse(await answer.json()).success);
  } finally {
    await Promise.all([signedOut.close(), signedIn.close()]);
    store.close();
  }
});

test('启动前查字体：这台机器上不报错；清过期的导出文件内容：空库清 0 份', () => {
  assert.doesNotThrow(() => documentsForApp.checkFonts());
  const store = new Store(':memory:');
  try {
    assert.equal(documentsForApp.purgeExportFiles(store), 0);
  } finally {
    store.close();
  }
});
