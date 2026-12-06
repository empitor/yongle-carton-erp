// 插座 importForAssistant 验收测试共用的现场：按名字找命令；用工具的一方给的服务和这一轮的会话
// （会话的格子存在内存里、附件是给的几份字节、推给页面的记下来），按名字调命令：直接执行、出卡片、点了确认后的执行。
// 订单导入的现场借聊天识别导入的夹具建识别导入（识别一律回两行的虚构订单），收件箱是记下调用的替身；临时目录、虚构数据。
import { createHash, randomUUID } from 'node:crypto';
import type { Actor, Store, toolKit } from '../../../core/server/index.js';
import { importForAssistant } from '../../server/index.js';
import { createOrderWorkflowFixture, importer } from '../../../../tests/support/assistant-workflow-fixture.js';
import { imageFixture } from '../../../../tests/support/import-fixtures.js';

/** 用工具的一方给的服务（插座的 ImportNeeds） */
export type Services = Parameters<typeof importForAssistant.taskView>[0];
/** 会话里的一份附件（名字和字节） */
type Upload = { name: string; bytes: Buffer };
/** 这一轮会话里换掉的：附件、谁在说（默认能识别、能导入的账号）、用户正看着的页面 */
type Turn = { uploads?: Upload[]; who?: Actor; page?: string };

const unused = () => {
  throw new Error('识别导入的命令不该回外壳调用');
};
/** 命令拿到的这一轮会话：推给页面的事件按插座写的那几种 */
type Conversation = Parameters<NonNullable<(typeof importForAssistant)['tools'][number]['confirmed']>>[0]['conversation'];
const shell: toolKit.ToolShell = { read: unused, prepare: unused, commit: unused, recordCard: unused };

/** 按名字找交给助手的命令，找不到报错 */
export function importTool(name: string) {
  const tool = importForAssistant.tools.find((t) => t.name === name);
  if (!tool) throw new Error('识别导入没有交出这条命令：' + name);
  return tool;
}

/** 一个会话：格子、推给页面的事件、这一轮的会话，和按名字调命令 */
export function talk(store: Store, services: Services) {
  const slots = new Map<string, string>();
  const slot = (name: string): toolKit.ToolSlot => ({
    where: '虚构会话的 ' + name,
    read: (schema) => {
      const raw = slots.get(name);
      return raw === undefined ? undefined : schema.parse(JSON.parse(raw));
    },
    write: (value) => void slots.set(name, JSON.stringify(value)),
  });
  const events: { event: string; data: unknown }[] = [];
  const threadId = randomUUID();
  const conversation = (turn: Turn = {}): Conversation => {
    const uploads = turn.uploads ?? [];
    const files = uploads.map((u) => ({
      id: randomUUID(),
      name: u.name,
      mime: 'image/png',
      size: u.bytes.byteLength,
      sha256: createHash('sha256').update(u.bytes).digest('hex'),
    }));
    return {
      threadId,
      requestId: randomUUID(),
      page: turn.page ?? '',
      files,
      open: (attachmentId) => {
        const i = attachmentId ? files.findIndex((x) => x.id === attachmentId) : files.length === 1 ? 0 : -1;
        if (i < 0) throw new Error('请说明是当前会话里的哪一份附件。');
        return { meta: files[i], bytes: uploads[i].bytes };
      },
      slot,
      check: () => turn.who ?? importer,
      signal: new AbortController().signal,
      emit: (event, data) => void events.push({ event, data }),
    };
  };
  const ctx = (c: Conversation) => ({ store, services, tools: shell, conversation: c });
  /** 直接执行（用工具的一方名单里直接执行的那几次） */
  const run = (name: string, args: unknown, c = conversation()) => {
    const call = importTool(name).check(args);
    if (!call.run) throw new Error(name + ' 不能直接执行');
    return call.run(ctx(c));
  };
  /** 出确认卡片 */
  const card = (name: string, args: unknown, c = conversation()) => {
    const call = importTool(name).check(args);
    if (!call.card) throw new Error(name + ' 没有卡片');
    return call.card(ctx(c));
  };
  /** 人点了确认：按卡片存下来的参数执行 */
  const confirm = (name: string, stored: unknown, c = conversation()) => {
    const tool = importTool(name);
    if (!tool.confirmed) throw new Error(name + ' 没有确认后的执行');
    return tool.confirmed(ctx(c), stored);
  };
  return { slot, slots, events, conversation, run, card, confirm };
}

/** 订单导入的现场：识别导入、正式导入、到货识别用夹具的；收件箱替身转进来的是一份新上传的订单图片 */
export function orderScene() {
  const f = createOrderWorkflowFixture();
  const inboxCalls: unknown[][] = [];
  const services: Services = {
    imports: f.imports,
    execution: f.execution,
    receiptAi: f.deps.receiptAi,
    orderTasks: importForAssistant.orderTasks(),
    fromInbox: {
      item: (_store, id) => ({ fileName: id === 1 ? '虚构收件订单.png' : null, excerpt: '虚构收件文字' }),
      toImport: async (_store, id, raw, by) => {
        inboxCalls.push([id, raw, by.id]);
        const bytes = Buffer.concat([imageFixture(), Buffer.from('虚构收件' + id)]);
        return { workspaceId: (await f.imports.upload(bytes, '虚构收件订单.png', true)).workspace.id };
      },
    },
  };
  /** 页面上传、识别好的一份订单工作区 */
  const recognized = async (name: string, bytes = imageFixture()) => {
    const w = (await f.imports.upload(bytes, name, true)).workspace;
    return f.imports.analyze(w.id, { expectedRevision: w.revision }, undefined, importer);
  };
  return { ...talk(f.store, services), f, services, inboxCalls, recognized, close: () => f.close() };
}
