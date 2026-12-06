// 插座 importForAssistant 的命令（tools）：交出的 12 条、每条能直接执行还是出卡片、参数怎么校验，
// 和插上去以后走得通：会话附件识别→改→预览→出卡片→确认导入，收件箱转进来，页面正看着的工作区，到货识别。
// 用工具的一方给服务和这一轮的会话（会话的格子在内存里），不经助手；重写识别导入时靠这些判断插座有没有接对。临时目录、虚构数据。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { z } from 'zod';
import { pageHref } from '../../../core/shared/index.js';
import { ImportExecutionService, importForAssistant } from '../../server/index.js';
import { arrivalAssistantFixture } from '../../../../tests/support/arrival-assistant-fixture.js';
import { imageFixture } from '../../../../tests/support/import-fixtures.js';
import { importer } from '../../../../tests/support/assistant-workflow-fixture.js';
import { importTool, orderScene, talk } from './import-for-assistant-scene.js';

const workspaceOf = z.looseObject({ workspace: z.looseObject({ id: z.string(), revision: z.number() }) });
const taskOf = z.looseObject({ task: z.looseObject({ id: z.string(), state: z.string(), workspaceId: z.string() }) });
const storedTasks = z.object({ activeId: z.string(), tasks: z.array(z.looseObject({ id: z.string() })) });

test('交出 12 条：订单导入按流程先后 11 条、最后到货识别；都是流程类，能直接执行、出卡片、确认后执行的照旧', () => {
  const offered = importForAssistant.tools.map((t) =>
    [t.name, t.risk, t.offers?.run ? 'run' : '-', t.offers?.card ? 'card' : '-', t.confirmed ? 'confirmed' : '-'].join(' '),
  );
  assert.deepEqual(offered, [
    'order_import.list workflow run - -',
    'order_import.from_inbox workflow - card confirmed',
    'order_import.attach workflow run - -',
    'order_import.start workflow run - -',
    'order_import.get workflow run - -',
    'order_import.edit workflow run card confirmed',
    'order_import.match workflow run card confirmed',
    'order_import.preview workflow run - -',
    'order_import.execute workflow - card confirmed',
    'order_import.retry workflow run - -',
    'order_import.undo workflow run card confirmed',
    'arrival.recognize workflow run card confirmed',
  ]);
  for (const t of importForAssistant.tools) assert.match(t.description, /\S{8}/, t.name + ' 有给模型看的说明');
});

test('参数：start 不写类型当订单；多给参数、改明细不带行号、一张卡片超过 6 份的都拒绝', () => {
  assert.deepEqual(importTool('order_import.start').check({}).args, { recognitionType: 'order' });
  assert.deepEqual(importTool('order_import.from_inbox').check({ inboxId: 1, expectedVersion: 2 }).args, {
    inboxId: 1,
    expectedVersion: 2,
    recognitionType: 'order',
  });
  assert.throws(() => importTool('order_import.get').check({ taskId: undefined, extra: 1 }));
  const setLine = { op: 'set-line', field: 'quantity', value: '1', reason: '虚构' };
  assert.throws(() => importTool('order_import.edit').check({ expectedRevision: 1, operations: [setLine] }));
  const ids = Array.from({ length: 7 }, () => randomUUID());
  assert.throws(() => importTool('order_import.execute').check({ workspaceIds: ids }));
  assert.throws(() => importTool('arrival.recognize').check({ attachmentId: 'not-a-uuid' }));
});

test('会话附件识别→改表头→预览→出卡片→确认导入：任务存在会话的 orderWorkflow 一格，页面跟着跳过去', async () => {
  const s = orderScene();
  try {
    const turn = s.conversation({ uploads: [{ name: '虚构订单.png', bytes: imageFixture() }] });
    const started = workspaceOf.and(taskOf).parse(await s.run('order_import.start', {}, turn));
    assert.equal(s.f.recognitionCalls(), 1, '识别一次');
    const stored = storedTasks.parse(JSON.parse(s.slots.get('orderWorkflow') ?? 'null'));
    assert.equal(stored.activeId, started.task.id);
    assert.deepEqual(s.events.at(-1), {
      event: 'effect',
      data: {
        type: 'navigate',
        url: pageHref('ai-import', { workspace: started.workspace.id }),
        workspaceId: started.workspace.id,
        taskId: started.task.id,
        state: started.task.state,
      },
    });
    const header = { op: 'set-header', field: 'taxRate', value: '0%', reason: '虚构核对税率' };
    await s.run('order_import.edit', { expectedRevision: started.workspace.revision, operations: [header] });
    await s.run('order_import.match', { line: 2, createNew: true });
    await s.run('order_import.preview', {});
    const card = await s.card('order_import.execute', {});
    assert.equal(card.label, '正式导入订单：虚构订单.png（聊天验收客户）');
    const done = z.looseObject({ order: z.looseObject({ number: z.string() }) }).parse(
      await s.confirm('order_import.execute', card.args),
    );
    const view = importForAssistant.taskView(s.services, s.slot);
    assert.equal(view.tasks[0].state, 'imported');
    assert.equal(view.tasks[0].result?.orderNumber, done.order.number);
    const again = taskOf.parse(await s.run('order_import.get', {}));
    assert.equal(again.task.state, 'imported', '再读还是已导入，不重复建');
  } finally {
    s.close();
  }
});

test('收件箱转进来：卡片按收件箱给的条目写，点了才转（交给收件箱的是条目、版本、类型和谁），转来的算这次对话交来的', async () => {
  const s = orderScene();
  try {
    const card = await s.card('order_import.from_inbox', { inboxId: 1, expectedVersion: 3 });
    assert.equal(card.label, '把收件箱第 1 条转进 AI 导入');
    assert.deepEqual(card.summary, [
      { label: '收件箱条目', value: '虚构收件订单.png' },
      { label: '转成', value: '客户订单（还不识别）' },
    ]);
    assert.equal(s.inboxCalls.length, 0, '出卡片不转');
    const attached = taskOf.parse(await s.confirm('order_import.from_inbox', card.args));
    assert.deepEqual(s.inboxCalls, [[1, { kind: 'order', expectedVersion: 3 }, importer.id]]);
    assert.equal(attached.task.state, 'uploaded', '转进来还不识别');
    assert.equal(importForAssistant.ownTask(s.conversation()), true);
    const noFile = await s.card('order_import.from_inbox', { inboxId: 2, expectedVersion: 1 });
    assert.deepEqual(noFile.summary?.[0], { label: '收件箱条目', value: '虚构收件文字' }, '没有文件名写收件箱截好的文字');
    s.services.fromInbox.item = () => ({ fileName: null, excerpt: '长'.repeat(300) });
    const long = await s.card('order_import.from_inbox', { inboxId: 3, expectedVersion: 1 });
    assert.equal(long.summary?.[0]?.value, '长'.repeat(300), '截多少归收件箱，识别导入不另截');
  } finally {
    s.close();
  }
});

test('用户正看着的工作区已选成到货单：同一份文件不当订单识别，不上传、不调模型', async () => {
  const s = orderScene();
  try {
    const w = (await s.f.imports.upload(imageFixture(), '虚构到货.png', true)).workspace;
    s.f.imports.setMode(w.id, { expectedRevision: w.revision, mode: 'arrival' });
    const turn = s.conversation({
      uploads: [{ name: '虚构到货.png', bytes: imageFixture() }],
      page: pageHref('ai-import', { workspace: w.id }),
    });
    await assert.rejects(async () => s.run('order_import.start', {}, turn), /已选择到货单识别/);
    assert.equal(s.f.recognitionCalls(), 0);
    assert.equal(s.slots.size, 0, '没建任务');
  } finally {
    s.close();
  }
});

test('到货识别：点名的工作区出卡片写文件名；已识别过的直接交回识别结果，不再调模型、不入库', async () => {
  const a = await arrivalAssistantFixture();
  try {
    const unusedInbox = () => {
      throw new Error('到货识别不读收件箱');
    };
    const s = talk(a.store, {
      imports: a.manager,
      execution: new ImportExecutionService(a.store, a.manager),
      receiptAi: a.ai,
      orderTasks: importForAssistant.orderTasks(),
      fromInbox: { item: unusedInbox, toImport: unusedInbox },
    });
    const card = await s.card('arrival.recognize', { workspaceId: a.workspace.id });
    assert.equal(card.label, '把识别工作区当到货单识别：' + a.workspace.fileName);
    const result = z
      .looseObject({ workspaceId: z.string(), recognized: z.looseObject({ reference: z.string() }), message: z.string() })
      .parse(await s.confirm('arrival.recognize', card.args, s.conversation({ who: a.actor })));
    assert.equal(result.workspaceId, a.workspace.id);
    assert.equal(result.recognized.reference, 'FICTIONAL-DH-TEST');
    assert.equal(result.message, '到货单识别完成，还没有入库。');
    assert.equal(a.requests.length, 0, '没调模型');
  } finally {
    a.close();
  }
});
