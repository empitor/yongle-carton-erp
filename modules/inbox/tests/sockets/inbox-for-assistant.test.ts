// 插座 inboxForAssistant 的工具（inbox.*）：助手拿它们拼工具目录，账号读法、导入记录读法、新建订单由使用方给（这里给虚构的）。
// 放进收件箱先出卡片、确认后才存；列表文字截到 200 字、按编号读全文；改状态和从收件新建订单先出方案（试一遍不落库）、确认后执行。
// 重写收件箱时靠这些测试判断插座有没有接对。内存库、虚构数据。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { z } from 'zod';
import { Store, type Actor, type toolKit } from '../../../core/server/index.js';
import { inboxForAssistant } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { readAs } from '../../../../tests/support/read-result.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEAQH/7yMK/gAAAABJRU5ErkJggg==', 'base64');
const unused = () => {
  throw new Error('收件箱工具不该回外壳调用');
};
const shell: toolKit.ToolShell = { read: unused, prepare: unused, commit: unused, recordCard: unused };
const item = z.looseObject({ id: z.number(), text: z.string(), status: z.string(), version: z.number(), handledByName: z.string().nullable(), order: z.unknown() });

/** 使用方给的东西（虚构）：账号只有测试的这一个；没有导入记录；新建订单记下收到的正文，回一张虚构订单 */
function setup(store: Store, files: { name: string; mime: string }[] = []) {
  const created: Record<string, unknown>[] = [];
  const services = {
    accounts: { listAccounts: () => [{ id: actor.id, name: actor.name }] },
    inbox: {
      records: { importedOrders: () => new Map(), importSources: () => [] },
      orders: {
        input: (patch: Record<string, unknown>) => ({ ...patch, 整理过: true }),
        create: (order: Record<string, unknown>) => {
          created.push(order);
          return { id: 7, number: 'ZX-虚构-7', version: 1 };
        },
      },
    },
  };
  const metas = files.map((f) => ({ ...f, id: randomUUID(), size: png.byteLength, sha256: 'x'.repeat(64) }));
  const conversation: toolKit.ToolConversation = {
    threadId: randomUUID(),
    requestId: randomUUID(),
    page: '',
    files: metas,
    open: (id) => {
      const meta = id ? metas.find((m) => m.id === id) : metas.length === 1 ? metas[0] : undefined;
      if (!meta) throw new Error('说清是哪一份附件');
      return { meta, bytes: png };
    },
    slot: () => {
      throw new Error('收件箱不用会话里的格子');
    },
    check: () => actor,
    signal: new AbortController().signal,
    emit: () => {},
  };
  const ctx = { store, services, tools: shell };
  return { ctx, talk: { ...ctx, conversation }, created };
}
const tool = (name: string) => {
  const found = inboxForAssistant.tools.find((t) => t.name === name);
  if (!found) throw new Error('没有这个工具：' + name);
  return found;
};
function withStore(work: (store: Store) => Promise<void> | void) {
  const store = new Store(':memory:');
  return Promise.resolve(work(store)).finally(() => store.close());
}
/** 放进一段文字，按编号读回整条 */
function addText({ talk, ctx }: ReturnType<typeof setup>, text: string) {
  const { id } = readAs(tool('inbox.add').confirmed?.(talk, { text }), { id: z.number() });
  return item.parse(tool('inbox.list').check({ id }).read?.(ctx, actor));
}
const unsigned = (e: unknown) => e instanceof Error && 'status' in e && e.status === 401;

test('四条收件箱工具：查是只读，改状态和新建订单出方案，放进收件箱是流程类（只出卡片）', () => {
  assert.deepEqual(inboxForAssistant.tools.map((t) => t.name).sort(), ['inbox.add', 'inbox.create_order', 'inbox.list', 'inbox.set_status']);
  assert.equal(tool('inbox.list').risk, 'read');
  for (const name of ['inbox.set_status', 'inbox.create_order']) {
    assert.equal(tool(name).risk, 'review');
    assert.ok(tool(name).commit);
  }
  assert.equal(tool('inbox.add').risk, 'workflow');
  assert.deepEqual(tool('inbox.add').offers, { run: false, card: true });
  assert.throws(() => tool('inbox.list').check({ limit: 51 }), '一次最多 50 条');
  assert.throws(() => tool('inbox.add').check({ text: '' }), '文字不能是空的');
});

test('放进收件箱：卡片写文字或文件名；确认后存进去（图片按图片收）；不给内容的拒绝', () =>
  withStore(async (store) => {
    const { talk } = setup(store, [{ name: '虚构.png', mime: 'image/png' }]);
    const add = tool('inbox.add');
    const textCard = await add.check({ text: '虚构客户说月底对账' }).card?.(talk);
    assert.deepEqual(textCard?.summary, [{ label: '文字', value: '虚构客户说月底对账' }]);
    const fileCard = await add.check({}).card?.(talk);
    assert.equal(fileCard?.label, '放进收件箱：虚构.png');
    assert.deepEqual(fileCard?.args, { attachmentId: talk.conversation.files[0].id });
    const text = readAs(add.confirmed?.(talk, textCard?.args), { status: z.literal('pending'), message: z.literal('已放进收件箱。') });
    const image = readAs(add.confirmed?.(talk, fileCard?.args), { id: z.number() });
    assert.notEqual(text.id, image.id);
    const none = setup(store).talk;
    assert.throws(() => add.confirmed?.(none, {}), /text 和 attachmentId 给一个/);
    const read = readAs(tool('inbox.list').check({ id: image.id }).read?.(setup(store).ctx, actor), { kind: z.literal('image'), fileName: z.literal('虚构.png') });
    assert.equal(read.id, image.id);
  }));

test('查收件箱：列表文字只给前 200 字，按编号读全文；没登录不给读', () =>
  withStore((store) => {
    const { talk, ctx } = setup(store);
    const long = '虚'.repeat(250);
    const added = readAs(tool('inbox.add').confirmed?.(talk, { text: long }), { id: z.number() });
    const read = (args: unknown, who: Actor | null = actor) => tool('inbox.list').check(args).read?.(ctx, who);
    const listed = readAs(read({ limit: 5 }), { rows: z.array(item) });
    assert.equal(listed.rows.find((r) => r.id === added.id)?.text, '虚'.repeat(200));
    assert.equal(inboxForAssistant.excerpt(long), listed.rows.find((r) => r.id === added.id)?.text, '给卡片截的那一段和列表里的一样');
    assert.equal(inboxForAssistant.excerpt(null), '');
    assert.equal(item.parse(read({ id: added.id })).text, long);
    for (const args of [{ id: added.id }, {}]) assert.throws(() => read(args, null), unsigned);
  }));

test('改收件状态：方案里有改前改后（试一遍不落库），确认后才改，处理人写名字', () =>
  withStore((store) => {
    const parts = setup(store),
      { ctx } = parts;
    const added = addText(parts, '虚构收件');
    const setStatus = tool('inbox.set_status');
    const plan = setStatus.check({ id: added.id, status: 'ignored', expectedVersion: added.version }).build?.(ctx, actor, 'b');
    assert.ok(plan);
    assert.deepEqual(plan.args, { id: added.id, input: { status: 'ignored', expectedVersion: added.version } });
    assert.equal(plan.label, '更新收件箱状态');
    assert.equal(item.parse(plan.before).status, 'pending');
    assert.equal(item.parse(plan.after).status, 'ignored');
    const before = item.parse(tool('inbox.list').check({ id: added.id }).read?.(ctx, actor));
    assert.equal(before.status, 'pending', '出方案不落库');
    const after = item.parse(setStatus.commit?.(ctx, plan, actor, 'b'));
    assert.equal(after.status, 'ignored');
    assert.equal(after.handledByName, actor.name);
  }));

test('从收件新建订单：方案里的订单正文按使用方的整理、定好请求号；确认后用使用方的新建订单，收件记下单号', () =>
  withStore((store) => {
    const parts = setup(store),
      { ctx, created } = parts;
    const added = addText(parts, '虚构客户要 500 只纸箱');
    const make = tool('inbox.create_order');
    const plan = make.check({ id: added.id, expectedVersion: added.version, order: { customerId: 1 } }).build?.(ctx, actor, 'b');
    assert.ok(plan);
    const args = readAs(plan.args, {
      module: z.literal('orders'),
      inboxId: z.literal(added.id),
      input: z.strictObject({ expectedVersion: z.literal(added.version), requestId: z.uuid(), order: z.unknown() }),
    });
    assert.deepEqual(args.input.order, { customerId: 1, 整理过: true });
    assert.equal(plan.label, '从收件新建订单');
    assert.deepEqual(created, [], '出方案不建订单');
    const done = readAs(make.commit?.(ctx, plan, actor, 'b'), { item, order: z.unknown() });
    assert.deepEqual(done.order, { id: 7, number: 'ZX-虚构-7', version: 1 });
    assert.deepEqual(created, [{ customerId: 1, 整理过: true, requestId: args.input.requestId }]);
    assert.equal(done.item.status, 'converted');
    assert.deepEqual(readAs(done.item.order, { number: z.string() }).number, 'ZX-虚构-7');
  }));

test('卡片上的收件：按编号读，标题写文件名、发件人或正文开头；改状态的卡片写改成什么，连带改了写状态前后', () =>
  withStore((store) => {
    const parts = setup(store),
      { ctx } = parts;
    assert.deepEqual(inboxForAssistant.cards.map((c) => c.kind), ['inbox']);
    const [card] = inboxForAssistant.cards;
    const added = addText(parts, '虚构客户要五百只纸箱，下周三送到虚构地址，请安排');
    const row = card.read(ctx, added.id, actor);
    assert.ok(row);
    assert.equal(card.title(row), '收件 虚构客户要五百只纸箱，下周三送到虚构地址');
    assert.equal(card.title({ id: 3, fileName: '虚构.png', text: '虚构' }), '收件 虚构.png');
    assert.equal(card.describesChanges, true);
    const plan = tool('inbox.set_status').check({ id: added.id, status: 'ignored', expectedVersion: added.version }).build?.(ctx, actor, 'b');
    assert.ok(plan);
    assert.deepEqual(card.detail?.(ctx, plan, row, row), [{ label: '改成', value: '已忽略' }]);
    assert.deepEqual(card.detail?.(ctx, { ...plan, tool: 'inbox.create_order' }, row, row), []);
    assert.deepEqual(card.changes?.({ status: 'pending' }, { status: 'converted' }), [{ label: '状态', value: '待处理 → 已处理' }]);
    assert.deepEqual(card.changes?.({ status: 'pending' }, { status: 'pending' }), []);
    assert.throws(() => card.read(ctx, added.id + 99, actor), (e: unknown) => e instanceof Error && 'status' in e && e.status === 404);
  }));
