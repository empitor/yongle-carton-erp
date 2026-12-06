// 插座 aiForApp：AI 接入交给装配的（插座在 modules/ai/server/sockets/ai-for-app.ts）：只经 modules/ai/server/index.ts 拿插座值。
// AI 设置库的默认位置、打开 AI 设置（不给位置是内存里的）、AI 设置的地址只给超级管理员；提示词库的默认目录、
// 登记过的三个提示词模块、一次打开三个管理器、列模块的地址和一个模块的地址。提示词库放临时目录；测试进程的 DB_PATH、配置目录指向临时目录。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { aiForApp } from '../../server/index.js';
// 三个提示词模块由用它的模块登记：订单、送货单识别在识别导入，助手的人设在助手
import '../../../import/server/index.js';
import '../../../assistant/server/index.js';
import { actor, superActor } from '../../../../tests/support/actor-fixture.js';
import { mountRouter } from '../../../../tests/support/http-fixture.js';

test('AI 设置：默认在配置目录的 ai/settings.sqlite；不给位置打开的在内存里；地址只给超级管理员账号', async () => {
  assert.ok(aiForApp.settings.defaultPath().endsWith(join('ai', 'settings.sqlite')));
  const settings = aiForApp.settings.open();
  let who: typeof actor | ReturnType<typeof superActor> = actor;
  const served = await mountRouter('/api/ai/settings', aiForApp.settings.router(settings, () => who));
  try {
    assert.equal((await fetch(served.api + '/ai/settings')).status, 403);
    who = superActor();
    const view = await fetch(served.api + '/ai/settings');
    assert.equal(view.status, 200);
    assert.ok(z.looseObject({ model: z.string() }).safeParse(await view.json()).success);
  } finally {
    await served.close();
    settings.close();
  }
});

test('提示词：默认目录在业务库目录的 ai-prompts；三个模块各开一个管理器，列模块和读一个模块的地址', async () => {
  assert.ok(aiForApp.prompts.defaultDirectory().endsWith('ai-prompts'));
  const modules = aiForApp.prompts.modules();
  assert.deepEqual(modules.map((m) => m.id).sort(), ['assistant', 'sales-order', 'supplier-delivery']);
  const dir = mkdtempSync(join(tmpdir(), 'erp-prompts-'));
  const managers = aiForApp.prompts.openAll(dir);
  const list = await mountRouter('/api/ai/prompt-modules', aiForApp.prompts.listRouter(() => superActor()));
  const order = modules.find((m) => m.id === 'sales-order');
  assert.ok(order);
  const one = await mountRouter(order.apiPath, aiForApp.prompts.router('sales-order', managers['sales-order'], 'prompt-csrf'));
  try {
    assert.ok(Object.values(managers).every((m) => m) && existsSync(dir));
    const listed = z.array(z.looseObject({ id: z.string(), apiPath: z.string() })).parse(await (await fetch(list.api + '/ai/prompt-modules')).json());
    assert.deepEqual(listed.map((m) => [m.id, m.apiPath]).sort(), modules.map((m) => [m.id, m.apiPath]).sort());
    const view = await fetch(one.origin + order.apiPath);
    assert.equal(view.status, 200);
    assert.equal(z.looseObject({ csrfToken: z.string() }).parse(await view.json()).csrfToken, 'prompt-csrf');
  } finally {
    await Promise.all([list.close(), one.close()]);
    for (const manager of Object.values(managers)) manager.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
