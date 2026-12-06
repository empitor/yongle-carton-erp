// 插座 documentsForAssistant：助手拿 tools 拼工具目录（documents.*、exports.list），jobs.status 用 exports 列没交付完的导出。
// 只读的四条读模板、单据内容、导出进度和最近的导出；documents.export 不带交付后改状态的直接导出并等浏览器交回执，
// 带的出卡片（先排一遍版、写明动哪张、出库的试一遍），确认后只生成文件、单据状态不变。
// 重写单据导出时靠这些测试判断插座有没有接对。内存库、虚构数据，文件由真的排版生成。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { z } from 'zod';
import { rehearse, Store, type Actor, type toolKit } from '../../../core/server/index.js';
import { documentsForAssistant } from '../../server/index.js';
import { actor, pageActor } from '../../../../tests/support/actor-fixture.js';
import { setup } from '../../../../tests/support/document-fixture.js';
import { readAs } from '../../../../tests/support/read-result.js';

const boss = pageActor({ id: 'doc-boss', name: '虚构老板', permissions: ['business:edit'], role: 'super_admin' });
const other = pageActor({ id: 'doc-other', name: '虚构业务员乙', permissions: ['business:edit'], role: 'admin' });
const exportLine = z.strictObject({ 导出时间: z.string(), 单据: z.string(), 格式: z.string(), 文件名: z.string(), 交付: z.string(), 文件: z.string().optional(), 导出编号: z.string() });

/** 工具的现场：卡片要的外壳只给 recordCard（标题写种类和编号，给了试执行就在回滚点里跑一遍并记下）；emit 记下推给页面的 */
function context(store: Store, onEmit: (data: unknown) => void = () => {}) {
  const tried: unknown[] = [];
  const unused = () => {
    throw new Error('单据导出工具只回外壳要卡片行');
  };
  const tools: toolKit.ToolShell = {
    read: unused,
    prepare: unused,
    commit: unused,
    recordCard: (module, id, _who, rehearsal) => {
      if (rehearsal) tried.push(rehearse(store.db, rehearsal));
      return { title: module + ' ' + id, lines: [{ label: '虚构行', value: '虚构值' }] };
    },
  };
  const conversation: Parameters<NonNullable<(typeof documentsForAssistant)['tools'][number]['confirmed']>>[0]['conversation'] = {
    threadId: randomUUID(),
    requestId: randomUUID(),
    page: '',
    files: [],
    open: () => {
      throw new Error('单据导出不读附件');
    },
    slot: () => {
      throw new Error('单据导出不用会话里的格子');
    },
    check: () => actor,
    signal: new AbortController().signal,
    emit: (_event, data) => onEmit(data),
  };
  return { ctx: { store, services: {}, tools }, talk: { store, services: {}, tools, conversation }, tried };
}
const tool = (name: string) => {
  const found = documentsForAssistant.tools.find((t) => t.name === name);
  if (!found) throw new Error('没有这个工具：' + name);
  return found;
};
const read = (store: Store, name: string, args: unknown, who: Actor | null = actor) => tool(name).check(args).read?.(context(store).ctx, who);
function withSetup(work: (d: ReturnType<typeof setup>) => Promise<void> | void) {
  const d = setup();
  return Promise.resolve(work(d)).finally(() => d.store.close());
}

test('五条工具：四条只读，documents.export 是流程类（能直接导出也能出卡片）；导出的参数核对标记和种类对得上', () => {
  assert.deepEqual(documentsForAssistant.tools.map((t) => t.name).sort(), ['documents.export', 'documents.preview', 'documents.status', 'documents.templates', 'exports.list']);
  for (const name of ['documents.templates', 'documents.preview', 'documents.status', 'exports.list']) assert.equal(tool(name).risk, 'read', name);
  assert.deepEqual(tool('documents.export').offers, { run: true, card: true });
  assert.ok(tool('documents.export').confirmed);
  const base = { id: 1, format: 'docx', expectedVersion: 1, requestId: randomUUID() };
  assert.throws(() => tool('documents.export').check({ ...base, kind: 'delivery', markOrdered: true }), /只有采购订货单可以标记已订货/);
  assert.throws(() => tool('documents.export').check({ ...base, kind: 'purchase', markShipped: true }), /只有送货单可以导出出库/);
});

test('只读的几条：模板、单据内容、导出进度和最近的导出；没登录不给', () =>
  withSetup(async (d) => {
    assert.ok(readAs(read(d.store, 'documents.templates', {}), {}));
    const form = readAs(read(d.store, 'documents.preview', { kind: 'purchase', id: d.purchase.id }), { rows: z.array(z.unknown()) });
    assert.ok(form.rows.length > 0);
    const made = await d.docs.generate(d.exp('purchase', d.purchase.id, { markOrdered: false }), actor);
    assert.equal(readAs(read(d.store, 'documents.status', { exportId: made.exportId }), { exportId: z.string() }).exportId, made.exportId);
    const listed = readAs(read(d.store, 'exports.list', {}), { 共: z.literal(1), 列表: z.array(exportLine), 还有更多: z.literal(false) });
    assert.deepEqual(listed.列表[0].单据, '采购单 ' + d.purchase.id);
    for (const [name, args] of [['documents.templates', {}], ['documents.status', { exportId: made.exportId }], ['exports.list', {}]] as const)
      assert.throws(() => read(d.store, name, args, null), (e: unknown) => e instanceof Error && 'status' in e && e.status === 401, name);
  }));

test('最近的导出：写成中文，普通账号只看自己的，超级管理员看全部；pending 只列没交付完的', () =>
  withSetup(async (d) => {
    const { docs } = d;
    const add = async (who: Actor, completed = false) => {
      const made = await docs.generate(d.exp('purchase', d.purchase.id, { markOrdered: false, requestId: randomUUID() }), who);
      if (completed) {
        docs.delivered(made.exportId, who);
        docs.complete(made.exportId, made.sha256, who);
      }
      return made.exportId;
    };
    const mine = await add(actor);
    await add(other);
    await add(actor, true);
    const page = { limit: 20, offset: 0 };
    assert.equal(documentsForAssistant.exports(d.store, actor, page).total, 2);
    assert.equal(documentsForAssistant.exports(d.store, boss, page).total, 3);
    const pending = documentsForAssistant.exports(d.store, actor, { ...page, pending: true });
    assert.deepEqual(pending.rows.map((r) => exportLine.parse(r).导出编号), [mine]);
    assert.deepEqual([pending.rows[0].单据, pending.rows[0].格式, pending.rows[0].交付], ['采购单 ' + d.purchase.id, 'Word', '已生成，还没下载']);
  }));

test('直接导出：生成文件推给页面下载，等浏览器交回执后回交付完成的进度；单据状态由交回执那一步改', () =>
  withSetup(async (d) => {
    const { docs } = d;
    // 页面收到文件就下载、交回执（和人工下载同一个接口）
    const { talk } = context(d.store, (data) => {
      const file = readAs(readAs(data, { file: z.unknown() }).file, { exportId: z.string(), sha256: z.string() });
      docs.delivered(file.exportId, actor);
      docs.complete(file.exportId, file.sha256, actor);
    });
    const run = tool('documents.export').check(d.exp('purchase', d.purchase.id, { markOrdered: false })).run;
    const status = readAs(await run?.(talk), { completedAt: z.string(), deliveryStatus: z.literal('completed') });
    assert.ok(status.completedAt);
  }));

test('带标记的导出出卡片：订货单写到货安排、行号换成行键先排一遍版，行号不对的说清；确认后只生成文件、采购单不变', () =>
  withSetup(async (d) => {
    const { talk } = context(d.store);
    const args = d.exp('purchase', d.purchase.id, { schedule: [{ row: 1, quantity: '6000', dueDate: '2026-11-05' }] });
    const card = await tool('documents.export').check(args).card?.(talk);
    assert.equal(card?.label, '导出订货单并标记已订货：purchases ' + d.purchase.id);
    assert.deepEqual(card?.summary, [
      { label: '采购单', value: 'purchases ' + d.purchase.id },
      { label: '文件下载完成后', value: '采购单标记为已订货（待到货）' },
      { label: '虚构行', value: '虚构值' },
      { label: '到货安排 第 1 行', value: '6000，2026-11-05' },
    ]);
    const wrong = d.exp('purchase', d.purchase.id, { schedule: [{ row: 9, quantity: '1', dueDate: null }] });
    await assert.rejects(Promise.resolve(tool('documents.export').check(wrong).card?.(talk)), /订货单没有第 9 行/);
    const done = readAs(await tool('documents.export').confirmed?.(talk, card?.args), { exportId: z.string(), message: z.string() });
    assert.match(done.message, /等浏览器下载完成后单据状态才会改/);
    assert.equal(d.current().status, '待订货');
  }));

test('送货单出库的卡片：在回滚点里按交付后同一个出库试一遍，库里不变', () =>
  withSetup(async (d) => {
    const delivery = d.saveDelivery();
    const { talk, tried } = context(d.store);
    const card = await tool('documents.export').check(d.exp('delivery', delivery.id, { markShipped: true })).card?.(talk);
    assert.equal(card?.label, '导出送货单并出库：delivery ' + delivery.id);
    assert.equal(tried.length, 1, '试过一遍出库');
    assert.equal(d.flow.get(delivery.id).status, delivery.status, '试完回滚，送货单没变');
  }));
