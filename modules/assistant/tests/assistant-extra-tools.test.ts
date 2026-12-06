// 助手的系统维护（状态、体检、备份、清空预览）这几个工具本身（extra-tools.ts、tools/system.ts），和目录里的归组。
// 唛头、收件箱的工具归各自模块，验收在 modules/sales/tests/sockets/、modules/inbox/tests/sockets/。
// 内存库或临时目录、虚构数据。
import { tamperReceivedUnits } from '../../operations/tests/stock-changes-fixture.js';
import { flowChanges } from '../../flow/tests/flow-changes-fixture.js';
import { operationsReads } from '../../operations/server/index.js';
import { z } from 'zod';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assistantFixture, confirmCard, systemDeps } from '../../../tests/support/assistant-fixture.js';
import { Store, localAdministratorActor } from '../../core/server/index.js';
import { toolCatalog } from '../server/tool-catalog.js';
import { builtinPluginFor } from '../server/plugins.js';
import { resetPreview, systemBackup, systemCheck, systemStatus } from '../server/tools/system.js';
import { actor } from '../../../tests/support/actor-fixture.js';
import { clerk, flowFixture } from '../../../tests/support/flow-fixture.js';
import { orderedPurchase } from '../../../tests/support/receive-fixture.js';
import { readAs } from '../../../tests/support/read-result.js';

const admin = localAdministratorActor({ ...actor, role: 'super_admin' });

test('系统维护、唛头、收件箱、到货识别这些工具都在目录里，归到对的插件', () => {
  const names = toolCatalog.map((t) => t.name);
  for (const name of ['system.status', 'system.check', 'system.backup', 'management.reset_preview', 'marks.add', 'marks.remove', 'inbox.add', 'arrival.recognize'])
    assert.ok(names.some((registered) => registered === name), name);
  assert.equal(builtinPluginFor('system.backup'), 'system-maintenance');
  assert.equal(builtinPluginFor('management.reset'), 'system-maintenance');
  assert.equal(builtinPluginFor('chat.delete'), 'chat-records');
  assert.equal(builtinPluginFor('arrival.recognize'), 'order-import');
  assert.equal(builtinPluginFor('marks.remove'), 'inbox-marks');
});

test('聊天里让助手备份：只出确认卡片，写明会多出一份什么备份；人点了才备份', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'erp-extra-'));
  const f = assistantFixture([], { deps: { backup: { dataDir: dir, backupRoot: join(dir, 'backups-out') } } });
  try {
    const local = localAdministratorActor({ ...actor, role: 'super_admin' });
    const t = f.manager.create(local);
    // 模型连着要备份两次：两张卡片，一份都没做
    f.replies.push({ message: '', toolCalls: [{ name: 'system.backup', args: {} }, { name: 'system.backup', args: {} }] }, { message: '请在卡片上确认。' });
    const view = await f.manager.chat(t.id, f.input('备份一下', randomUUID()), local, 's', () => {}, () => local);
    const plans = view.messages.at(-1)?.plans;
    assert.ok(plans);
    assert.equal(plans.length, 2);
    assert.equal(plans[0].label, '马上做一次完整备份');
    const summary = plans[0].summary?.[0].value;
    assert.ok(typeof summary === 'string');
    assert.match(summary, /一份完整备份：整个数据目录/);
    assert.equal(existsSync(join(dir, 'backups-out')), false, '没点确认不备份');
    const done = readAs(await confirmCard(f, view, 0, local, 's'), { name: z.string() });
    assert.ok(existsSync(join(dir, 'backups-out', done.name, 'manifest.json')));
  } finally {
    f.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('系统状态、体检、清空预览、备份如实（tools/system.ts 只要库和备份设置）：备份进行中拒绝第二个、结束后标记复原', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'erp-system-'));
  const store = new Store(':memory:');
  try {
    const deps = { ...systemDeps(store, [1, 2]), backup: { dataDir: dir, backupRoot: join(dir, 'out') } };
    const status = systemStatus(deps);
    assert.deepEqual(Object.keys(status.records), [
      'customers', 'products', 'orders', 'suppliers', 'purchases', 'stock_movements', 'inbox_items', 'product_marks', 'assistant_threads',
    ]);
    assert.equal(status.records.customers, 0);
    assert.ok(status.schemaVersion > 0);
    assert.equal(status.databaseMegabytes, null);
    assert.equal(status.backups.total, 0);
    assert.equal(systemCheck(deps).healthy, true);
    const preview = resetPreview(deps, { scope: 'all' }, admin);
    assert.equal(preview.workspaces, 2);
    assert.equal(preview.message, '这只是预览，什么都没删。');
    assert.equal(resetPreview(deps, { scope: 'business' }, admin).workspaces, undefined);
    assert.throws(() => resetPreview(deps, { scope: 'nope' }, admin));
    deps.backingUp = true;
    await assert.rejects(systemBackup(deps, { check: () => admin }), /已经有一个备份在进行中/);
    deps.backingUp = false;
    const done = await systemBackup(deps, { check: () => admin });
    assert.equal(done.verified, true);
    assert.equal(deps.backingUp, false);
    assert.equal(systemStatus(deps).backups.total, 1);
    assert.equal(systemStatus(deps).backups.latest[0].kind, '手动');
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('体检带上库存一致性核对：照常到货不报；已到货缓存被改坏就报出问题、按项给数，不修数据', () => {
  const f = flowFixture(clerk);
  try {
    const p = orderedPurchase(f, clerk);
    const { arrival } = p.receive('400', '虚构送货单-体检');
    const deps = systemDeps(f.store);
    assert.equal(systemCheck(deps).healthy, true);
    const lineId = p.purchase.lines[0].id;
    const received = () => operationsReads.purchaseLineReceived(f.store.db, [p.purchase.id]).find((l) => l.id === lineId)?.received_units;
    assert.equal(received(), 400_000);
    // 已到货缓存从 400 张改成 1 张（千分整数；这张采购单只有这一条明细）
    tamperReceivedUnits(f.store, [p.purchase.id], 1000 - 400_000);
    const check = systemCheck(deps);
    assert.equal(check.healthy, false);
    assert.deepEqual(check.problems, ['采购单 ' + p.purchase.number + ' 的' + f.raw.name + '已到货记 1 张，按到货单算 400 张']);
    assert.deepEqual(check.inventory, {
      reversedNotZero: 0, pendingWithMovements: 0, effectiveWithReversals: 0, orphanMovements: 0, ledgerMismatches: 0,
      receivedMismatches: 1, taskProgressMismatches: 0, unfinished: 0,
      bookQuantity: 0, bookValue: 0, bookOddities: 0,
    });
    assert.match(check.message, /^发现 1 个问题。/);
    assert.equal(received(), 1000, '只报不修');
    // 到货单内容坏了：体检照样出结果，库存核对报“没做完”，另报这张内容读不出来（财务也读不出来的同一张只报一次），完整性这些照常
    flowChanges(f.store, clerk).tamper('flow_documents', arrival.id, '$.lines[0].quantity', '虚构坏数');
    const broken = systemCheck(deps);
    assert.deepEqual(broken.problems, [
      '库存一致性核对没做完：到货单 ' + arrival.number + ' 的内容读不出来，采购已到货没有核对',
      '到货单 ' + arrival.number + ' 的内容读不出来，列表和汇总里先略过了，请联系维护人员在库里改好',
    ]);
    assert.equal(broken.unreadable, 1);
    assert.deepEqual(broken.integrity, ['ok']);
    assert.equal(broken.inventory.unfinished, 1);
  } finally {
    f.store.close();
  }
});
