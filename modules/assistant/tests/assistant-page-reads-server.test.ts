// 助手页面按结构认服务端发来的数据（modules/assistant/web/chat-events.ts 的回复事件、单据导出给的导出文件结构 documentsWebForAssistant.exportedFile）：
// 喂的都是内存里的助手服务真实产生的（模型用替身），经 JSON 来回一次，和浏览器收到的一样。
// 上传附件、语音识别的回答按接口表有类型（服务端的返回值编译时按表查），页面不再按结构认。
import { salesWrites } from '../../../tests/support/sales-writes.js';
import { businessBase } from '../../../tests/support/business-base-fixture.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { documentsWebForAssistant } from '../../documents/web/index.js';
import { orderSchema } from '../../sales/shared/index.js';
import { routeChatEvent, type ChatEventHandlers } from '../web/chat-stream.js';
import { readExportFile } from '../web/chat-events.js';
import { assistantFixture, confirmCard, autoConfirmAssistant } from '../../../tests/support/assistant-fixture.js';
import { createOrderWorkflowFixture, importer } from '../../../tests/support/assistant-workflow-fixture.js';
import { setup } from '../../../tests/support/document-fixture.js';
import { imageFixture } from '../../../tests/support/import-fixtures.js';
import { startHttp } from '../../../tests/support/http-fixture.js';
import { replyNative } from '../../../tests/support/fake-deepseek.js';
import { actor } from '../../../tests/support/actor-fixture.js';
import { downloadOf } from '../server/chat/tool-step.js';

/** 服务端推给页面的样子：经 JSON 来回（值是 undefined 的键丢掉），和页面从事件流读到的一样 */
const wire = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
const call = (name: string, args: Record<string, unknown>, message = '') => ({ message, toolCalls: [{ name, args }] });

/** 把一轮里服务端发的事件全交给页面的分派（routeChatEvent），记下每个处理收到了什么；认不出会抛错 */
function routeAll(events: readonly (readonly [string, unknown])[]) {
  const got: Record<string, unknown[]> = {};
  const keep =
    (name: string) =>
    (...args: unknown[]) => {
      (got[name] ??= []).push(args.length > 1 ? args : args[0]);
    };
  const on: ChatEventHandlers = {
    pageCommand: keep('pageCommand'),
    effect: keep('effect'),
    speaker: keep('speaker'),
    draft: keep('draft'),
    said: keep('said'),
    reasoning: keep('reasoning'),
    modelProgress: keep('modelProgress'),
    progress: keep('progress'),
    result: keep('result'),
    error: keep('error'),
  };
  for (const [event, data] of events) routeChatEvent(event, wire(data), on);
  return got;
}
const effectTypes = (got: Record<string, unknown[]>) =>
  (got.effect ?? []).map((e) => z.looseObject({ type: z.string().optional() }).parse(e).type);

test('页面认得服务端发的说话人、先说的话、正文、思考、进度和命令进度', async () => {
  const f = assistantFixture([
    { speaker: 'le', ...call('records.search', { module: 'products', filters: { q: '虚构' } }, '我先查一下虚构纸箱。') },
    replyNative({ reasoning: '虚构的思考内容', content: '【小勒】查好了。' }),
  ]);
  try {
    await f.say(f.manager.create(actor).id, '查一下虚构纸箱');
    const got = routeAll(f.events);
    assert.deepEqual([...new Set(got.speaker)], ['le'], '每一轮先告诉页面是谁在说');
    assert.ok(got.said?.length && got.draft?.length && got.progress?.length && got.modelProgress?.length);
    assert.ok(got.reasoning?.length, '思考内容交给了思考那一块');
  } finally {
    f.close();
  }
});

test('页面认得服务端发的“业务变了、刷新”和“打开页面”两种效果', async () => {
  const f = autoConfirmAssistant();
  try {
    const base = businessBase(actor, f.store),
      customer = base.customer({ name: '虚构客户' }),
      product = base.product({ name: '虚构纸箱' });
    const order = salesWrites(f.store).saveOrder(
      orderSchema.parse({
        customerId: customer.id,
        orderDate: '2026-10-25',
        deliveryDate: '2026-10-30',
        status: '已确认',
        lines: [{ productId: product.id, productName: product.name, quantity: 100, unit: '只', unitPriceCents: 100 }],
      }),
    );
    f.replies.push(call('records.propose_save', { module: 'orders', id: order.id, patch: { deliveryDate: '2027-01-02' } }), call('ui.open', { module: 'orders' }));
    await f.say(f.manager.create(actor).id, '把这张订单交期改成2027-01-02，再打开订单页');
    assert.deepEqual(effectTypes(routeAll(f.events)), ['business', 'navigate']);
  } finally {
    f.close();
  }
});

test('页面认得识别订单时服务端发的“跳到识别任务”效果', async () => {
  const f = createOrderWorkflowFixture(undefined, { agent: { autoConfirm: true } });
  try {
    const attachment = await f.manager.attachments.upload(f.thread.id, imageFixture(), '客户采购订单.png', randomUUID(), importer);
    await f.send('帮我识别这张客户采购订单', [attachment.id]);
    assert.ok(effectTypes(routeAll(f.events.map((e) => [e.event, e.data] as const))).includes('navigate'));
  } finally {
    f.close();
  }
});

test('导出单据：直接导出的下载效果、消息里的导出文件、导出卡片执行结果里的文件，页面都按同一份结构认得', async () => {
  const a = assistantFixture(),
    f = setup(a.store);
  try {
    const t = a.manager.create(actor);
    a.replies.push(call('documents.export', f.exp('purchase', f.purchase.id, { markOrdered: false })), { message: '文件已导出。', toolCalls: [] });
    const events: [string, unknown][] = [];
    const view = await a.manager.chat(t.id, a.input('把这张采购单导出来', randomUUID()), actor, 'test', (event, data) => {
      events.push([event, data]);
      const file = z.looseObject({ type: z.string().optional(), file: documentsWebForAssistant.exportedFile.optional() }).parse(data).file;
      if (event === 'effect' && file) {
        f.docs.delivered(file.exportId, actor);
        f.docs.complete(file.exportId, file.sha256, actor);
      }
    }, () => actor);
    assert.deepEqual(effectTypes(routeAll(events)), ['download']);
    const exported = view.messages.at(-1)?.exports ?? [];
    assert.equal(exported.length, 1);
    assert.ok(documentsWebForAssistant.exportedFile.safeParse(wire(exported[0])).success, '消息里的导出文件');
    a.replies.push(call('documents.export', f.exp('purchase', f.purchase.id)), { message: '请确认。', toolCalls: [] });
    const carded = await a.manager.chat(t.id, a.input('导出并标记已订货', randomUUID()), actor, 'test', () => {}, () => actor);
    const done = z.looseObject({ file: z.unknown() }).parse(await confirmCard(a, carded, 0, actor, 'test'));
    assert.equal(readExportFile(wire(done.file)).markOrdered, true, '卡片执行结果里的文件');
  } finally {
    a.close();
  }
});

test('自动确认的导出卡片：结果里没有文件不推下载；文件认得出照推；有文件但对不上就报出哪份导出、哪几项，不悄悄不推', () => {
  const file = { exportId: 'e-虚构-1', url: '/api/documents/e-虚构-1/file', sha256: 'a'.repeat(64), filename: '虚构订货单.xlsx', markOrdered: true, markShipped: false };
  assert.equal(downloadOf({ id: 3 }, '导出订货单'), undefined);
  assert.deepEqual(downloadOf({ file: { ...file, message: '虚构说明' } }, '导出订货单'), { ...file, message: '虚构说明' });
  assert.throws(
    () => downloadOf({ file: { ...file, sha256: 1, markShipped: undefined } }, '导出订货单'),
    (e: unknown) => e instanceof Error && /导出订货单已执行/.test(e.message) && /导出编号 e-虚构-1/.test(e.message) && /sha256、markShipped/.test(e.message),
  );
  assert.throws(() => downloadOf({ file: '不是对象' }, '导出送货单'), /导出编号 没有）信息对不上：整份/);
});

test('服务端说这一轮失败（error 事件）：页面读事件流时交给出错那一块，再按服务端的说法报错', async () => {
  const f = assistantFixture(),
    h = await startHttp(f.store, { aiSettings: f.settings, assistant: f.manager });
  try {
    const t = z.object({ id: z.string() }).parse(await (await h.send('/assistant/threads', {}, h.cookie)).json());
    // 正文缺 requestId：服务端拒收，事件流以 error 结束
    const response = await h.send('/assistant/threads/' + t.id + '/chat', { text: '虚构问题' }, h.cookie);
    const body = await response.text();
    const events: [string, unknown][] = body
      .split(/\r?\n\r?\n/)
      .filter((block) => block.trim())
      .map((block) => {
        let event = 'message',
          data = '';
        for (const line of block.split(/\r?\n/)) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) data += (data ? '\n' : '') + line.slice(5).trim();
        }
        const parsed: unknown = JSON.parse(data);
        return [event, parsed];
      });
    assert.ok(events.some(([event]) => event === 'error'), '事件流以 error 结束');
    const got = routeAll(events);
    assert.equal(got.error?.length, 1);
    assert.equal(typeof got.error?.[0], 'string');
  } finally {
    await h.close();
    f.close();
  }
});
