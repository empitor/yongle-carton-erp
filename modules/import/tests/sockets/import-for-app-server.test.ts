// 插座 importForApp（服务端，插座在 modules/import/server/sockets/import-for-app.ts）：只经 modules/import/server/index.ts 拿插座值。
// 识别工作区的默认目录；按装配的顺序建到货识别、总入口、正式导入；AI 导入的地址（给了正式导入才有预览、执行）、
// 送货单原件的地址、导入记录读法。AI 设置在内存、提示词库和工作区放临时目录，不连模型；测试进程的 DB_PATH 指向临时目录。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { Store } from '../../../core/server/index.js';
import { aiForApp } from '../../../ai/server/index.js';
// 助手的人设也是提示词模块，一次打开三个要它登记过
import '../../../assistant/server/index.js';
import { importForApp } from '../../server/index.js';
import { pageActor } from '../../../../tests/support/actor-fixture.js';
import { fixedAuth, mountRouter } from '../../../../tests/support/http-fixture.js';

const staff = pageActor({ id: 'import-staff', name: '虚构业务员', permissions: ['business:edit'], role: 'admin' });

/** 和装配一样建好识别导入的几样，work 跑完关掉、删临时目录 */
async function withImports(
  work: (built: ReturnType<typeof build>) => Promise<void>,
) {
  const dir = mkdtempSync(join(tmpdir(), 'erp-import-app-'));
  const built = build(dir);
  try {
    await work(built);
  } finally {
    built.imports.close();
    for (const manager of Object.values(built.prompts)) manager.close();
    built.ai.close();
    built.store.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
function build(dir: string) {
  const store = new Store(':memory:');
  const ai = aiForApp.settings.open();
  const prompts = aiForApp.prompts.openAll(join(dir, 'prompts'));
  const receiptAi = importForApp.receiptAi(store, ai, prompts['supplier-delivery']);
  const imports = importForApp.open({
    directory: join(dir, 'workspaces'),
    archiveDirectory: join(dir, 'archive'),
    settings: ai,
    promptPresets: prompts['sales-order'],
    store,
    receiptAi,
  });
  return { store, ai, prompts, receiptAi, imports, execution: importForApp.execution(store, imports) };
}

test('识别工作区默认在业务库目录的 ai-imports', () => {
  assert.ok(importForApp.defaultDirectory().endsWith('ai-imports'));
});

test('AI 导入的地址：列工作区；给了正式导入才有预览（没有导入权限回 403），不给就没有这条地址', () =>
  withImports(async ({ store, imports, execution }) => {
    const who = () => staff;
    const full = await mountRouter('/api/ai/imports', importForApp.router(imports, who, { store, execution }));
    const bare = await mountRouter('/api/ai/imports', importForApp.router(imports, who, { store }));
    const post = (api: string) =>
      fetch(api + '/ai/imports/no-such/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-ERP-AI-Token': imports.csrfToken },
        body: '{}',
      });
    try {
      const list = await fetch(full.api + '/ai/imports');
      assert.equal(list.status, 200);
      assert.deepEqual(z.looseObject({ workspaces: z.array(z.unknown()) }).parse(await list.json()).workspaces, []);
      assert.equal((await post(full.api)).status, 403);
      assert.equal((await post(bare.api)).status, 404);
    } finally {
      await Promise.all([full.close(), bare.close()]);
    }
  }));

test('送货单原件的地址：没登录身份回 403，找不到原件回 404', () =>
  withImports(async ({ receiptAi }) => {
    const signedOut = await mountRouter('/api/flow', importForApp.receiptRouter(undefined, receiptAi));
    const signedIn = await mountRouter('/api/flow', importForApp.receiptRouter(fixedAuth(staff), receiptAi));
    try {
      const missing = '/flow/sources/' + randomUUID();
      assert.equal((await fetch(signedOut.api + missing)).status, 403);
      assert.equal((await fetch(signedIn.api + missing)).status, 404);
    } finally {
      await Promise.all([signedOut.close(), signedIn.close()]);
    }
  }));

test('导入记录读法：没导入过的工作区不在里面，订单没有来源工作区', () => {
  const store = new Store(':memory:');
  try {
    const records = importForApp.importRecords(store);
    assert.equal(records.importedOrders(['no-such']).size, 0);
    assert.deepEqual(records.importSources(1), []);
  } finally {
    store.close();
  }
});
