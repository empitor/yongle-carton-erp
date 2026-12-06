// 插座 salesForAssistant 的工具（marks.*）：助手拿它们拼工具目录。查产品下的唛头；挂唛头、移除唛头出的卡片写明产品和文件，
// 人点确认后按卡片存的参数挂上、拿掉，只影响唛头；确认卡片上的客户、产品、订单（cards）；没定客户的产品（unassignedProducts）。
// 重写客户产品订单时靠这些测试判断插座有没有接对。内存库、虚构数据。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Store, type Actor, type toolKit } from '../../../core/server/index.js';
import { salesForAssistant } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';
import { readAs } from '../../../../tests/support/read-result.js';
import { salesWrites } from '../../../../tests/support/sales-writes.js';
import { z } from 'zod';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEAQH/7yMK/gAAAABJRU5ErkJggg==', 'base64');
const unused = () => {
  throw new Error('唛头工具不该回外壳调用');
};
const shell: toolKit.ToolShell = { read: unused, prepare: unused, commit: unused, recordCard: unused };
/** 这一轮会话：附件就是给的这几份（没说编号且只有一份时用那一份） */
function talk(store: Store, files: { name: string; mime: string }[] = [], who: Actor = actor) {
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
      throw new Error('唛头不用会话里的格子');
    },
    check: () => who,
    signal: new AbortController().signal,
    emit: () => {},
  };
  return { store, services: {}, tools: shell, conversation };
}
const tool = (name: string) => {
  const found = salesForAssistant.tools.find((t) => t.name === name);
  if (!found) throw new Error('没有这个工具：' + name);
  return found;
};
const listMarks = (store: Store, productId: number, who: Actor | null = actor) =>
  readAs({ rows: tool('marks.list').check({ productId }).read?.(talk(store), who) }, { rows: z.array(z.looseObject({ id: z.number(), fileName: z.string(), version: z.number() })) }).rows;

function withStore(work: (store: Store) => Promise<void> | void) {
  const store = new Store(':memory:');
  return Promise.resolve(work(store)).finally(() => store.close());
}

test('三条唛头工具：查是只读，挂和移除是流程类（只出卡片、确认后执行，不直接执行）', () => {
  const { tools } = salesForAssistant;
  assert.deepEqual(tools.map((t) => t.name).sort(), ['marks.add', 'marks.list', 'marks.remove']);
  assert.equal(tool('marks.list').risk, 'read');
  for (const name of ['marks.add', 'marks.remove']) {
    assert.equal(tool(name).risk, 'workflow');
    assert.deepEqual(tool(name).offers, { run: false, card: true });
    assert.ok(tool(name).confirmed);
  }
  assert.throws(() => tool('marks.add').check({ productId: 1, title: 'x'.repeat(201) }), '标题最多 200 字');
  assert.throws(() => tool('marks.remove').check({ id: 1 }), '要带版本');
});

test('挂唛头：卡片写产品名、文件名、标题，定下是哪份附件；确认后原文件挂到产品下；不是 PDF 和图片的拒绝', () =>
  withStore(async (store) => {
    const product = businessBase(actor, store).product({ name: '虚构箱' });
    const ctx = talk(store, [{ name: '虚构唛头.png', mime: 'image/png' }]);
    const card = await tool('marks.add').check({ productId: product.id, title: '虚构正面' }).card?.(ctx);
    assert.equal(card?.label, '给产品挂唛头：虚构箱');
    assert.deepEqual(card?.summary, [
      { label: '产品', value: '虚构箱' },
      { label: '文件', value: '虚构唛头.png' },
      { label: '标题', value: '虚构正面' },
    ]);
    assert.equal(card?.args.attachmentId, ctx.conversation.files[0].id);
    const added = readAs(tool('marks.add').confirmed?.(ctx, card?.args), { id: z.number(), verified: z.literal(true) });
    assert.deepEqual(listMarks(store, product.id).map((m) => [m.id, m.fileName]), [[added.id, '虚构唛头.png']]);
    const word = talk(store, [{ name: '虚构.docx', mime: 'application/msword' }]);
    assert.throws(() => tool('marks.add').confirmed?.(word, { productId: product.id }), /只支持/);
    const gone = await tool('marks.add').check({ productId: 999 }).card?.(ctx);
    assert.equal(gone?.label, '给产品挂唛头：编号 999', '查不到的产品写编号');
  }));

test('移除唛头：卡片写产品和文件；确认后只拿掉这份，产品还在；没登录不给查', () =>
  withStore(async (store) => {
    const product = businessBase(actor, store).product({ name: '虚构箱' });
    const ctx = talk(store, [{ name: '虚构唛头.pdf', mime: 'application/pdf' }]);
    tool('marks.add').confirmed?.(ctx, { productId: product.id });
    const [mark] = listMarks(store, product.id);
    const card = await tool('marks.remove').check({ id: mark.id, expectedVersion: mark.version }).card?.(ctx);
    assert.equal(card?.label, '移除唛头：虚构唛头.pdf');
    assert.deepEqual(card?.warnings, ['只从产品上拿掉这份唛头，产品和订单不变。']);
    const removed = readAs(tool('marks.remove').confirmed?.(talk(store), card?.args), { productId: z.number(), message: z.string() });
    assert.equal(removed.productId, product.id);
    assert.deepEqual(listMarks(store, product.id), []);
    assert.ok(salesWrites(store).product(product.id), '产品还在');
    assert.throws(() => listMarks(store, product.id, null), (e: unknown) => e instanceof Error && 'status' in e && e.status === 401);
  }));

test('unassignedProducts：没定客户、没归档的产品，下过单的客户多的排前面，最多给 limit 个', () =>
  withStore((store) => {
    const base = businessBase(actor, store);
    const east = base.customer({ name: '虚构东海' }),
      west = base.customer({ name: '虚构西山' });
    const shared = base.product({ name: '虚构共用箱' }),
      lone = base.product({ name: '虚构没下单箱' });
    base.product({ name: '虚构有主箱', customerId: east.id });
    base.order(east, [base.line(shared, 10)]);
    base.order(west, [base.line(shared, 5)]);
    const all = salesForAssistant.unassignedProducts(store, 10);
    assert.equal(all.total, 2);
    assert.deepEqual(all.shown.map((p) => [p.id, p.orderedCustomers.length]), [[shared.id, 2], [lone.id, 0]]);
    assert.deepEqual(salesForAssistant.unassignedProducts(store, 1).shown.map((p) => p.name), ['虚构共用箱']);
  }));

/** 插座上的一种卡片（cards），找不到报错 */
function cardOf(kind: string) {
  const card = salesForAssistant.cards.find((c) => c.kind === kind);
  if (!card) throw new Error('没有这种卡片：' + kind);
  return card;
}
const versions = z.array(z.looseObject({ id: z.number(), archived: z.number() }));

test('卡片上的客户、产品、订单：读出带归档标记，标题写名称或单号（产品带所属客户，订单带客户），新建订单不写单号；版本号、人能改的字段', () =>
  withStore((store) => {
    const base = businessBase(actor, store),
      ctx = talk(store);
    assert.deepEqual(salesForAssistant.cards.map((c) => c.kind), ['customers', 'products', 'orders']);
    const customer = base.customer({ name: '虚构卡片客户' }),
      product = base.product({ name: '虚构卡片纸箱', customerId: customer.id }),
      order = base.order(customer, [base.line(product, 10)]);
    store.markArchived('customers', customer.id, actor.id);
    const c = cardOf('customers').read(ctx, customer.id, actor),
      p = cardOf('products').read(ctx, product.id, actor),
      o = cardOf('orders').read(ctx, order.id, actor);
    assert.ok(c && p && o);
    assert.equal(c.archived, true);
    assert.equal(o.archived, false);
    assert.equal(cardOf('customers').title(c), '客户 虚构卡片客户');
    assert.equal(cardOf('products').title(p), '产品 虚构卡片纸箱（虚构卡片客户）');
    assert.equal(cardOf('orders').title(o), '订单 ' + order.number + '（虚构卡片客户）');
    assert.equal(cardOf('orders').fresh?.(ctx, o), '订单（虚构卡片客户）');
    assert.equal(cardOf('orders').owns?.(o), true);
    assert.equal(cardOf('orders').owns?.({ supplierId: 1, lines: [] }), false);
    assert.equal(cardOf('customers').owns, undefined);
    assert.deepEqual(versions.parse(cardOf('customers').versions?.(store)).map((r) => [r.id, r.archived]), [[customer.id, 1]]);
    assert.deepEqual(versions.parse(cardOf('products').versions?.(store)).map((r) => r.id), [product.id]);
    assert.deepEqual(versions.parse(cardOf('orders').versions?.(store)).map((r) => r.id), [order.id]);
    assert.ok(cardOf('customers').editable?.top.includes('name'));
    assert.ok((cardOf('customers').editable?.lines.length ?? 0) > 0, '厂区另列');
    assert.ok(cardOf('orders').editable?.lines.includes('quantity'));
    assert.deepEqual(cardOf('products').editable?.lines, []);
    assert.equal(cardOf('customers').read(ctx, customer.id + 99, actor), undefined);
  }));
