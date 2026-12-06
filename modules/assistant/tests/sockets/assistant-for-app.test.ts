// 插座 assistantForApp：助手交给装配的（插座在 modules/assistant/server/sockets/assistant-for-app.ts）：只经 modules/assistant/server/index.ts 拿插座值。
// 助手工具设置库的默认位置；按装配给的依赖建助手、挂助手的地址（没登录回 401，登录后读助手状态）。
// 业务库和工具设置库在内存，模型是替身，不连 DeepSeek；测试进程的 DB_PATH 指向临时目录。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { join } from 'node:path';
import { z } from 'zod';
import { Store } from '../../../core/server/index.js';
import { assistantForApp } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { assistantDeps, makeSettings } from '../../../../tests/support/assistant-fixture.js';
import { fixedAuth, mountRouter } from '../../../../tests/support/http-fixture.js';

test('助手工具设置库默认在业务库目录的 ai-tools/tools.sqlite', () => {
  assert.ok(assistantForApp.toolSettingsPath().endsWith(join('ai-tools', 'tools.sqlite')));
});

test('建助手、挂助手的地址：没登录回 401，登录后读助手状态', async () => {
  const store = new Store(':memory:');
  const settings = makeSettings();
  const built = assistantDeps(store, settings);
  const manager = assistantForApp.open(built.deps);
  const signedOut = await mountRouter('/api/assistant', assistantForApp.router(manager, fixedAuth(null)));
  const signedIn = await mountRouter('/api/assistant', assistantForApp.router(manager, fixedAuth(actor)));
  try {
    assert.equal((await fetch(signedOut.api + '/assistant')).status, 401);
    const state = await fetch(signedIn.api + '/assistant');
    assert.equal(state.status, 200);
    assert.ok(z.record(z.string(), z.unknown()).safeParse(await state.json()).success);
  } finally {
    await Promise.all([signedOut.close(), signedIn.close()]);
    manager.registry.close();
    built.close();
    store.close();
    settings.close();
  }
});
