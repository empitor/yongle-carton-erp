// 助手的系统维护（状态、体检、备份、清空预览）、收件箱手动添加和读取、唛头挂上和移除这几个工具本身（extra-tools.ts、tools/system.ts、
// tools/documents-inbox.ts）。
// 内存库或临时目录、虚构数据。
import { MarkService } from '../../sales/server/index.js';
import { salesWrites } from '../../../tests/support/sales-writes.js';
import { businessBase } from '../../../tests/support/business-base-fixture.js';
import { inboxItemRows, seedConvertedItem } from '../../inbox/tests/inbox-support-fixture.js';
import { seedWorkspaceImport } from '../../import/tests/import-support-fixture.js';
import { tamperReceivedUnits } from '../../operations/tests/stock-changes-fixture.js';
import { flowChanges } from '../../flow/tests/flow-changes-fixture.js';
import { operationsReads } from '../../operations/server/index.js';
import { z } from 'zod';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assistantDeps, assistantFixture, confirmCard, makeSettings, systemDeps } from '../../../tests/support/assistant-fixture.js';
import { Store, type Actor, localAdministratorActor } from '../../core/server/index.js';
import { toolCatalog } from '../server/tool-catalog.js';
import { builtinPluginFor } from '../server/plugins.js';
import { AssistantExtraTools } from '../server/extra-tools.js';
import { AssistantAttachments } from '../server/attachments.js';
import type { ToolContext, ToolServices } from '../server/tools/context.js';
import { toolServices } from './assistant-support-fixture.js';
import type { WorkflowContext } from '../server/order-import-state.js';
import { field } from '../server/chat/result-fields.js';
import { documentInboxTools } from '../server/tools/documents-inbox.js';
import { resetPreview, systemBackup, systemCheck, systemStatus } from '../server/tools/system.js';
import { orderSchema } from '../../sales/shared/index.js';
import type { AssistantAttachment } from '../shared/index.js';
import { actor } from '../../../tests/support/actor-fixture.js';
import { clerk, flowFixture } from '../../../tests/support/flow-fixture.js';
import { orderedPurchase } from '../../../tests/support/receive-fixture.js';
import { readAs } from '../../../tests/support/read-result.js';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEAQH/7yMK/gAAAABJRU5ErkJggg==',
  'base64',
);
const admin = localAdministratorActor({ ...actor, role: 'super_admin' });
/** 流程类工具这一轮的会话：读附件和对话里一样，从这一轮的附件里取（attachments：读原件的那一份） */
function ctx(attachments: AssistantAttachments, files: AssistantAttachment[] = []): WorkflowContext {
  const check = () => admin;
  return {
    threadId: files[0]?.threadId ?? randomUUID(),
    actor: admin,
    requestId: randomUUID(),
    files,
    open: (attachmentId) => attachments.pick(files, attachmentId, check),
    check,
    signal: new AbortController().signal,
    emit: () => {},
  };
}

function attachedFile(store: Store, file: Pick<AssistantAttachment, 'name' | 'mime' | 'kind' | 'transfer'>) {
  const meta: AssistantAttachment = {
    ...file,
    id: randomUUID(),
    threadId: randomUUID(),
    size: png.byteLength,
    sha256: createHash('sha256').update(png).digest('hex'),
    createdAt: '2026-11-13T08:00:00.000Z',
    deleted: false,
  };
  const attachments = new AssistantAttachments(store);
  attachments.file = () => ({ meta, bytes: png });
  const { deps } = assistantDeps(store, makeSettings());
  const tools = new AssistantExtraTools({ store, receiptAi: deps.receiptAi, imports: deps.imports, backup: deps.backup, accounts: deps.accounts });
  return { tools, context: ctx(attachments, [meta]) };
}

const pngInfo = { mime: 'image/png', kind: 'image', transfer: 'image' } as const;
const inboxListShape = { rows: z.array(z.looseObject({ id: z.number() })) };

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

/** 读收件箱只给库和账号读法（处理人的名字，和收件箱页面同一个）：外壳、业务服务、AI 导入和别的服务一碰就报错 */
const untouched = (what: string): never => {
  throw new Error('读收件箱不该碰 ' + what);
};
function inboxReadContext(store: Store): ToolContext {
  const accounts: ToolServices['accounts'] = { listAccounts: () => [] };
  return {
    store,
    services: new Proxy(toolServices(store, { accounts }), {
      get: (all, key) => (key === 'accounts' ? all.accounts : untouched('ctx.services.' + String(key))),
    }),
    get ops() {
      return untouched('ctx.ops');
    },
    get flow() {
      return untouched('ctx.flow');
    },
    get imports() {
      return untouched('ctx.imports');
    },
    get tools() {
      return untouched('ctx.tools');
    },
  };
}

test('收件箱：手动添加文字和附件，不给内容就报错；列表里正文只给前 200 个字，按编号读全文；没登录不给读', async () => {
  const store = new Store(':memory:');
  try {
    const { tools, context } = attachedFile(store, { name: '虚构.png', ...pngInfo });
    const none = ctx(new AssistantAttachments(store));
    const text = readAs(tools.addToInbox({ text: '虚构客户说月底对账' }, none), {});
    assert.equal(text.status, 'pending');
    const attached = readAs(tools.addToInbox({}, context), {});
    assert.ok(attached.id);
    assert.throws(() => tools.addToInbox({}, none));
    assert.equal(inboxItemRows(store).length, 2);
    const long = '虚'.repeat(250);
    const added = readAs(tools.addToInbox({ text: long }, none), { id: z.number() });
    const readCtx = inboxReadContext(store);
    // 直接调收件箱的定义（不经外壳：这个现场里外壳一碰就报错）
    const inboxList = documentInboxTools.find((d) => d.name === 'inbox.list');
    const read = (args: unknown, who: Actor | null = actor) => inboxList?.check(args).read?.(readCtx, who);
    const listed = readAs(read({ limit: 5 }), inboxListShape);
    assert.equal(listed.rows.find((r) => r.id === added.id)?.text, '虚'.repeat(200));
    assert.equal(field(read({ id: added.id }), 'text'), long);
    for (const args of [{ id: added.id }, {}]) assert.throws(() => read(args, null), (e: unknown) => field(e, 'status') === 401);
  } finally {
    store.close();
  }
});

test('收件箱：转订单（AI）导入出的订单，助手读一条、读列表都看得到单号（和页面同一个读法，按导入记录查）', () => {
  const store = new Store(':memory:');
  try {
    const base = businessBase(actor, store);
    const customer = base.customer({ name: '虚构客户' }),
      product = base.product({ name: '虚构纸箱' });
    const order = salesWrites(store).saveOrder(
      orderSchema.parse({
        customerId: customer.id,
        orderDate: '2026-12-04',
        deliveryDate: '2026-12-11',
        status: '待确认',
        lines: [{ productId: product.id, productName: product.name, quantity: 100, unit: '只', unitPriceCents: 100 }],
      }),
    );
    // 转进 AI 导入的收件，和那份工作区正式导入时写下的导入记录（只造读的人要的几项）
    const mail = seedConvertedItem(store, 'order', 'ws-fictional', '虚构客户要纸箱');
    seedWorkspaceImport(store, 'ws-fictional', order);
    const inboxList = documentInboxTools.find((d) => d.name === 'inbox.list');
    const read = (args: unknown) => inboxList?.check(args).read?.(inboxReadContext(store), actor);
    const expected = { id: order.id, number: order.number, archived: false, deleted: false };
    assert.deepEqual(field(read({ id: mail }), 'order'), expected);
    assert.deepEqual(readAs(read({}), { rows: z.array(z.looseObject({ order: z.unknown() })) }).rows[0]?.order, expected);
  } finally {
    store.close();
  }
});

test('唛头：挂到产品、从产品上移除；只影响唛头（聊天里这两件事都先出确认卡片，见 assistant-boundaries）', async () => {
  const store = new Store(':memory:');
  try {
    const product = businessBase(actor, store).product({ name: '虚构箱' });
    const { tools, context } = attachedFile(store, { name: '虚构唛头.png', ...pngInfo });
    const added = readAs(tools.addMark({ productId: product.id }, context), { id: z.number() });
    const service = new MarkService(store);
    assert.equal(service.list(product.id).length, 1);
    assert.equal(service.list(product.id)[0].fileName, '虚构唛头.png');
    const args = { id: added.id, expectedVersion: service.get(added.id).version };
    const none = ctx(new AssistantAttachments(store));
    const removed = tools.removeMark(args, none);
    assert.equal(field(removed, 'verified'), true);
    assert.equal(service.list(product.id).length, 0);
    assert.ok(salesWrites(store).product(product.id), '产品还在');
    assert.throws(() => tools.addMark({ productId: product.id }, none), /哪一份附件/);
    const bad = attachedFile(store, { name: '虚构.docx', mime: 'application/msword', kind: 'office', transfer: 'file' });
    assert.throws(() => bad.tools.addMark({ productId: product.id }, bad.context), /只支持/);
  } finally {
    store.close();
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
