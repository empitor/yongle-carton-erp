// 聊天里识别导入订单的夹具：文件库（临时目录）、导入管理器、助手，模型替身按用户这句话调识别或正式导入。
import { salesWrites } from '../../../tests/support/sales-writes.js';
import { businessBase } from '../../../tests/support/business-base-fixture.js';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store, type Actor } from '../../core/server/index.js';
import { AssistantManager } from '../server/index.js';
import type { AgentOptions } from '../server/chat/agent-config.js';
import type { WorkflowToolContext } from '../server/tools/context.js';
import type { ImportManager } from '../../import/server/index.js';
import { importForApp, importForAssistant } from '../../import/server/index.js';
import { conversationSlot } from '../server/conversation-slots.js';
import type { AssistantAttachment } from '../shared/index.js';
import { assistantDeps, eventData, promptTable } from './assistant-support-fixture.js';
import { testImports } from '../../../tests/support/order-import-fixture.js';
import { fakeAiSettings, freshUserText, httpError, turnFailure, type AiTransport } from '../../../tests/support/fake-deepseek.js';
import type { ChatBody, ChatCall } from '../../../tests/support/fake-deepseek-wire.js';
import { imageFixture } from '../../../tests/support/import-fixtures.js';
import type { AiSettingsManager } from '../../ai/tests/ai-support-fixture.js';
import { today } from '../../core/shared/index.js';
import { actor as baseActor, grant } from '../../../tests/support/actor-fixture.js';

/** 能识别导入的账号 */
export const importer = { ...baseActor, permissions: grant('business:edit', 'import:execute') };
const actor = importer;
/** 识别结果：两行、单价四位小数、写明的合计 */
export const workflowAnalysis = () => ({
  header: {
    buyerName: '聊天验收客户',
    supplierName: '宁波甬勒包装制品有限公司',
    orderDate: today(),
    deliveryDate: today(),
    currency: '人民币',
    statedTotalQuantity: '200',
    statedTotalAmount: '246.90',
  },
  lines: ['聊天纸箱甲', '聊天纸箱乙'].map((name, i) => ({
    productName: name,
    specification: i ? '200×150×100' : '300×200×150',
    quantity: '100',
    unit: '只',
    unitPrice: '1.2345',
    statedAmount: '123.45',
  })),
  warnings: [],
});
/** 识别导入交给助手的命令，按名字找 */
function importTool(name: string) {
  const tool = importForAssistant.tools.find((t) => t.name === name);
  if (!tool) throw new Error('识别导入没有交出这条命令：' + name);
  return tool;
}
/**
 * 直接调识别导入交给助手的命令（和对话里同一个上下文：这个助手的服务、给的这一轮会话），不经模型和助手的卡片名单：
 * 能直接执行的就执行；只出卡片的（从收件箱转入）当人已经点了确认，按给的参数执行
 */
/** 对话里这一轮的会话（推给页面的是助手的回复事件） */
type Conversation = WorkflowToolContext['conversation'];
export async function callImportTool(manager: AssistantManager, name: string, args: unknown, conversation: Conversation) {
  const tool = importTool(name),
    checked = tool.check(args),
    ctx = manager.tools.inConversation(manager, conversation);
  if (checked.run) return checked.run(ctx);
  if (!tool.confirmed) throw new Error(name + ' 不能直接执行，也没有确认后的执行');
  return tool.confirmed(ctx, checked.args);
}
/** 正式导入：出卡片、确认两步合在一起，给直接调命令的测试用（聊天里是助手出卡片、人点确认） */
export async function importOrders(
  manager: AssistantManager,
  conversation: Conversation,
  args: { taskId?: string; workspaceIds?: string[] } = {},
) {
  const tool = importTool('order_import.execute'),
    ctx = manager.tools.inConversation(manager, conversation);
  const card = await tool.check(args).card?.(ctx);
  if (!card || !tool.confirmed) throw new Error('正式导入应当出卡片、确认后执行');
  return tool.confirmed(ctx, card.args);
}
/** 直接调命令时这一轮会话里换掉的几样（别的会话、换了的身份、这一轮的附件、推给页面的） */
type ConversationOver = Partial<Pick<Conversation, 'threadId' | 'requestId' | 'check' | 'signal' | 'emit'>> & {
  files?: AssistantAttachment[];
};
/** 模型替身的状态：记下的请求、排队的回答（可以是现算回答的函数）、识别调用次数、识别是否故障 */
type ModelStandIn = { requests: ChatCall[]; replies: unknown[]; recognitionCalls: number; broken: boolean };
const isThunk = (v: unknown): v is () => unknown => typeof v === 'function';

/** 这一轮第一次问模型时，按用户这句话决定调哪个工具 */
function controlReply(body: ChatBody) {
  const text = freshUserText(body);
  if (text !== null) {
    if (/确认导入/.test(text)) return { message: '调用正式导入服务', toolCalls: [{ name: 'order_import.execute', args: {} }] };
    if (/识别.*订单|订单.*识别/.test(text) && !/只阅读|解释|是什么/.test(text))
      return { message: '调用订单识别服务', toolCalls: [{ name: 'order_import.start', args: { recognitionType: 'order' } }] };
  }
  // 这一轮有调用没做成：替身把服务器交给它的原因说出来（真模型会用自己的话转述）
  const failure = turnFailure(body);
  if (failure) return { message: '没做成：' + failure, toolCalls: [] };
  return { message: '已读取识别结果，未执行其他修改。', toolCalls: [] };
}

/** 接上模型替身的设置：助手对话按 replies 或 controlReply 回答，识别一律回 workflowAnalysis */
function standInSettings(model: ModelStandIn, wrap?: (t: AiTransport) => AiTransport) {
  return fakeAiSettings({
    wrap,
    chat: (body, call) => {
      model.requests.push(call);
      const global = JSON.stringify(body).includes('ERP 里的业务助手小甬和小勒');
      if (!global) {
        model.recognitionCalls++;
        // 普通上游错误：识别类不自动重发（503、429 算限流，会按秒退避重试）
        if (model.broken) return httpError(500);
      }
      const next = global ? model.replies.shift() || controlReply(body) : workflowAnalysis();
      return isThunk(next) ? next() : next;
    },
  }).settings;
}

type Reviewed = { poNumber: string; buyerName?: string; newCustomer?: boolean; file?: Buffer; name?: string };
/**
 * 页面上人工上传、识别、核对过的一份：填了订单号（buyerName 给了也改客户名），产品按名称对上（没有就建），
 * 客户对上已有的第一个，newCustomer 时选“新建”。文件默认是图片后面接上订单号（每份内容不同）。
 */
async function reviewWorkspace(store: Store, imports: ImportManager, o: Reviewed) {
  const file = o.file ?? Buffer.concat([imageFixture(), Buffer.from(o.poNumber)]);
  let w = (await imports.upload(file, o.name ?? o.poNumber + '.png', true)).workspace;
  w = await imports.analyze(w.id, { expectedRevision: w.revision }, undefined, actor);
  const header = (field: string, value: string) => ({ op: 'set-header' as const, field, value, reason: '虚构人工核对' });
  const operations = [header('purchaseOrderNumber', o.poNumber), ...(o.buyerName ? [header('buyerName', o.buyerName)] : [])];
  w = imports.edit(w.id, { expectedRevision: w.revision, operations }, 'manual', actor);
  if (!w.draft) throw new Error('识别以后没有识别结果');
  const products = Object.fromEntries(
    w.draft.lines.map((line) => {
      const name = line.fields.productName.value;
      if (name === null) throw new Error('识别结果里有一行没有产品名');
      const p = salesWrites(store).products().find((p) => p.name === name) || businessBase(actor, store).product({ name });
      return [line.id, { mode: 'existing' as const, id: p.id, version: p.version }];
    }),
  );
  const c = salesWrites(store).customers()[0];
  const customer = o.newCustomer ? { mode: 'new' as const } : { mode: 'existing' as const, id: c.id, version: c.version };
  return imports.mapping(w.id, { expectedRevision: w.revision, mapping: { customer, products, roundingPolicy: 'exact-cents' } }, actor);
}

/** 助手的全套依赖：识别导入（原件在临时目录）、到货识别、三个提示词模块，彼此用的是同一份 */
function workflowDeps(store: Store, dir: string, settings: AiSettingsManager, receiptSettings: AiSettingsManager) {
  const prompts = promptTable();
  const receiptAi = importForApp.receiptAi(store, receiptSettings, prompts['supplier-delivery']);
  const imports = testImports({
    store,
    directory: join(dir, 'imports'),
    archiveDirectory: join(dir, 'archive'),
    settings,
    promptPresets: prompts['sales-order'],
    receiptAi,
  });
  return { prompts, imports, built: assistantDeps(store, settings, { prompts, receiptAi, imports }) };
}

/**
 * options.settings：传进来就用它（预览实例的“真实模型”模式），不装模型替身，replies 不起作用。
 * options.agent：不给就和真实的一样（正式导入只出确认卡片）；只测识别导入流程本身的测试传 { autoConfirm: true }。
 * options.wrap：在假 DeepSeek 前面插一层（预览实例用它把识别的回复放慢，界面上看得到进度一步步出来）。
 * options.receiptSettings：到货识别另用的设置（预览实例的送货单替身）；不给就和订单识别同一个。
 */
export function createOrderWorkflowFixture(
  databasePath?: string,
  options: {
    settings?: AiSettingsManager;
    agent?: AgentOptions;
    wrap?: (t: AiTransport) => AiTransport;
    receiptSettings?: AiSettingsManager;
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'erp-assistant-orders-')),
    store = new Store(databasePath || join(dir, 'erp.sqlite'));
  const model: ModelStandIn = { requests: [], replies: [], recognitionCalls: 0, broken: false };
  const settings = options.settings || standInSettings(model, options.wrap);
  const { prompts, imports, built } = workflowDeps(store, dir, settings, options.receiptSettings ?? settings),
    { execution } = built.deps,
    manager = new AssistantManager(built.deps, { agent: options.agent });
  businessBase(actor, store).customer({ name: '聊天验收客户' });
  const thread = manager.create(actor),
    events: { event: string; data: Record<string, unknown> }[] = [];
  const send = (text: string, attachmentIds: string[] = [], requestId = randomUUID(), who: Actor = actor) =>
    manager.chat(thread.id, { text, attachmentIds, requestId }, who, 'session', (event, data) => events.push({ event, data: eventData.parse(data) }), () => who);
  const current = () => {
    const state = manager.view(thread.id, actor).orderWorkflow;
    const task = state?.tasks.find((t) => t.id === state.activeId);
    if (!task) throw new Error('这个会话里还没有正在识别的订单');
    return imports.get(task.workspaceId);
  };
  /**
   * 直接调命令时这一轮的会话（默认这个会话、能导入的账号）：读附件和对话里一样，从这一轮的附件里取；
   * 会话里的格子和对话里一样存在会话里（owner：会话的主人）
   */
  const ctx = (over: ConversationOver = {}, owner: Actor = actor): Conversation => {
    const files = over.files ?? [],
      check = over.check ?? (() => owner),
      threadId = over.threadId ?? thread.id;
    return {
      threadId,
      requestId: over.requestId ?? randomUUID(),
      page: '',
      files,
      open: (attachmentId) => manager.attachments.pick(files, attachmentId, check),
      slot: conversationSlot(store, threadId, owner, check),
      check,
      signal: over.signal ?? new AbortController().signal,
      emit: over.emit ?? (() => {}),
    };
  };
  /** 直接调识别导入的一条命令（callImportTool）：默认这个助手、这个会话 */
  const call = (name: string, args: unknown, conversation = ctx(), on = manager) => callImportTool(on, name, args, conversation);
  const reviewedWorkspace = (o: Reviewed) => reviewWorkspace(store, imports, o);
  const { replies, requests } = model;
  return {
    dir,
    store,
    settings,
    manager,
    /** 建助手用的全套依赖（三个提示词模块的表、到货识别……） */
    deps: built.deps,
    /** 三个提示词模块的管理器本身（挂设置页地址用；deps.prompts 是同一张表按助手要的形状给的） */
    promptModules: prompts,
    imports,
    execution,
    thread,
    replies,
    requests,
    events,
    send,
    current,
    ctx,
    call,
    reviewedWorkspace,
    recognitionCalls: () => model.recognitionCalls,
    broken: (v: boolean) => (model.broken = v),
    close() {
      manager.registry.close();
      built.close();
      imports.close();
      for (const prompt of Object.values(prompts)) prompt.close();
      settings.close();
      store.close();
      // Windows 上杀毒扫描会短暂占住刚建的 SQLite 文件，删目录要重试几次
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    },
  };
}
