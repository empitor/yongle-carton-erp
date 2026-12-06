// 插座 inboxForApp（服务端，插座在 modules/inbox/server/sockets/inbox-for-app.ts）：只经 modules/inbox/server/index.ts 拿插座值。
// 收件箱的地址（列收件；没给机器人时机器人的地址回 503，给了列三家）、机器人设置库的默认位置和打开、按设置建连接（不开始连）、
// 每日清理旧收件。设置库放临时目录、业务库在内存；测试进程的配置目录指向临时目录。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { Store } from '../../../core/server/index.js';
import { inboxForApp } from '../../server/index.js';
import { noAccounts, superActor } from '../../../../tests/support/actor-fixture.js';
import { fixedAuth, mountRouter } from '../../../../tests/support/http-fixture.js';

/** 没有导入记录的读法 */
const noImports = { importedOrders: () => new Map(), importSources: () => [] };

test('机器人设置库默认在配置目录的 bots/bots.sqlite；打开建在给的位置，没存 Secret 时没有提醒', () => {
  assert.ok(inboxForApp.bots.defaultSettingsPath().endsWith(join('bots', 'bots.sqlite')));
  const dir = mkdtempSync(join(tmpdir(), 'erp-bots-'));
  const settings = inboxForApp.bots.openSettings(join(dir, 'bots.sqlite'));
  try {
    assert.ok(existsSync(join(dir, 'bots.sqlite')));
    assert.equal(settings.credentialWarning(), undefined);
  } finally {
    settings.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('收件箱的地址：列收件；没给机器人时机器人的地址回 503，给了列三家（没开始连）', async () => {
  const store = new Store(':memory:');
  const dir = mkdtempSync(join(tmpdir(), 'erp-bots-'));
  const settings = inboxForApp.bots.openSettings(join(dir, 'bots.sqlite'));
  const bots = inboxForApp.bots.connect(store, settings);
  const auth = fixedAuth(superActor());
  const without = await mountRouter('/api/inbox', inboxForApp.router(store, { records: noImports, accounts: noAccounts, auth }));
  const withBots = await mountRouter('/api/inbox', inboxForApp.router(store, { records: noImports, accounts: noAccounts, auth, bots }));
  try {
    const list = await fetch(without.api + '/inbox');
    assert.equal(list.status, 200);
    assert.deepEqual(z.looseObject({ rows: z.array(z.unknown()) }).parse(await list.json()).rows, []);
    assert.equal((await fetch(without.api + '/inbox/bots')).status, 503);
    const views = z.array(z.looseObject({ channel: z.string() })).parse(await (await fetch(withBots.api + '/inbox/bots')).json());
    assert.equal(views.length, 3);
  } finally {
    await Promise.all([without.close(), withBots.close()]);
    bots.stop();
    settings.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('每日清理旧收件：空库清 0 条', () => {
  const store = new Store(':memory:');
  try {
    assert.equal(inboxForApp.purgeOld(store), 0);
  } finally {
    store.close();
  }
});
