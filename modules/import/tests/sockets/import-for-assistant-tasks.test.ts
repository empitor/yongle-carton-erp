// 插座 importForAssistant 的识别任务读法：orderTasks（正在识别的任务）、taskView（会话页的任务视图）、
// ownTask（卡片名单判断“是不是这次对话交来的”）。任务存在会话给的格子 orderWorkflow 里，存下来的样子不变。
// 重写识别导入时靠这些判断插座有没有接对。临时目录、虚构数据。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { z } from 'zod';
import { importForAssistant } from '../../server/index.js';
import { imageFixture } from '../../../../tests/support/import-fixtures.js';
import { importer } from '../../../../tests/support/assistant-workflow-fixture.js';
import { orderScene } from './import-for-assistant-scene.js';

test('orderTasks：每次建一份空的“正在识别的任务”，彼此不相干', () => {
  const one = importForAssistant.orderTasks(),
    two = importForAssistant.orderTasks();
  assert.equal(one.running.size, 0);
  one.running.add('虚构任务');
  assert.equal(two.running.size, 0);
});

test('taskView：没存过是空的；交出的任务不带服务器核对用的那份，存下来的还在', async () => {
  const s = orderScene();
  try {
    assert.deepEqual(importForAssistant.taskView(s.services, s.slot), { tasks: [] });
    await s.run('order_import.start', {}, s.conversation({ uploads: [{ name: '虚构订单.png', bytes: imageFixture() }] }));
    const view = importForAssistant.taskView(s.services, s.slot);
    assert.equal(view.tasks.length, 1);
    const [task] = view.tasks;
    assert.equal(view.activeId, task.id);
    assert.equal(task.fileName, '虚构订单.png');
    assert.ok(task.attachmentId, '记着是哪份附件');
    assert.ok(['needs_review', 'awaiting_confirmation'].includes(task.state), '识别好了：' + task.state);
    assert.equal('observed' in task, false, '不交出 observed');
    const observed = z.looseObject({ observed: z.looseObject({ revision: z.number() }) });
    const stored = z.object({ tasks: z.array(observed) }).parse(JSON.parse(s.slots.get('orderWorkflow') ?? 'null'));
    assert.equal(stored.tasks[0].observed.revision, s.f.imports.get(task.workspaceId).revision, '格子里照旧存着 observed');
  } finally {
    s.close();
  }
});

test('taskView：识别中的任务这个进程没在跑是“中断”，在跑照旧；原工作区没了是“已移除”', async () => {
  const s = orderScene();
  try {
    const w = await s.recognized('虚构订单.png');
    const at = new Date().toISOString();
    const task = (id: string, workspaceId: string) => ({
      id,
      workspaceId,
      fileName: '虚构订单.png',
      fileHash: w.fileHash,
      state: 'recognizing',
      updatedAt: at,
    });
    const [running, stopped, gone] = [randomUUID(), randomUUID(), randomUUID()];
    s.slot('orderWorkflow').write({ tasks: [task(running, w.id), task(stopped, w.id), task(gone, randomUUID())] });
    s.services.orderTasks.running.add(running);
    const states = importForAssistant.taskView(s.services, s.slot).tasks.map((t) => [t.state, t.error]);
    assert.deepEqual(states, [
      ['recognizing', undefined],
      ['interrupted', '上次识别已中断，原件和旧识别结果保留；可明确要求重试。'],
      ['missing', '原工作区已移除，正式业务及聊天附件不受影响。'],
    ]);
  } finally {
    s.close();
  }
});

test('ownTask：这次对话上传识别的算，关联进来的别的工作区不算；没有这份任务、没有编辑权限的报错', async () => {
  const s = orderScene();
  try {
    assert.throws(() => importForAssistant.ownTask(s.conversation()), /当前会话尚未关联该订单任务/);
    await s.run('order_import.start', {}, s.conversation({ uploads: [{ name: '虚构订单.png', bytes: imageFixture() }] }));
    const own = importForAssistant.taskView(s.services, s.slot).activeId;
    assert.equal(importForAssistant.ownTask(s.conversation()), true);
    const other = await s.recognized('虚构别人的订单.png', Buffer.concat([imageFixture(), Buffer.from('别人')]));
    await s.run('order_import.attach', { workspaceId: other.id });
    assert.equal(importForAssistant.ownTask(s.conversation()), false, '当前任务是关联进来的');
    assert.equal(importForAssistant.ownTask(s.conversation(), own), true, '点名自己交来的那份');
    assert.throws(() => importForAssistant.ownTask(s.conversation(), randomUUID()), /当前会话尚未关联该订单任务/);
    const viewer = { ...importer, permissions: [] };
    assert.throws(() => importForAssistant.ownTask(s.conversation({ who: viewer })), /没有执行此操作的权限/);
  } finally {
    s.close();
  }
});
