import '../../../shared/business-pages/index.js';
import { z } from 'zod';
import { createHash, randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, ProblemLog, count, many } from '../../core/server/index.js';
import { rows as tableRows } from '../schema/rows.js';
import { RunLog } from '../../system/tests/system-support-fixture.js';
import { PromptPresetManager } from '../../ai/tests/ai-support-fixture.js';
import { AssistantManager, inboxForImport, type AssistantDeps } from '../server/manager.js';
import { AssistantTools } from '../server/tools.js';
import type { ToolContext, ToolServices } from '../server/tools/context.js';
import type { SystemDeps } from '../server/tools/system.js';
import { assistantDefaultPreset } from '../server/default-prompt.js';
import { importForApp } from '../../import/server/index.js';
import { defaultPromptPreset, supplierDefaultPreset } from '../../import/tests/import-support-fixture.js';
import { testImports } from '../../../tests/support/order-import-fixture.js';
import type { AgentOptions } from '../server/chat/agent-config.js';
import type { AgentBudgetLimits } from '../server/budget.js';
import type { ToolChatMessage } from '../../ai/server/index.js';
import type { AiSettingsManager } from '../../ai/tests/ai-support-fixture.js';
import type { PlanCard, ThreadView } from '../shared/index.js';
import type { PromptModuleId } from '../../ai/shared/index.js';
import { fakeAiSettings, fakeKey, scriptedResult, turnFailure, type AiTransport, type FakeChat } from '../../../tests/support/fake-deepseek.js';
import type { ChatCall } from '../../../tests/support/fake-deepseek-wire.js';
import type { FakeToolOptions } from '../../../tests/support/fake-deepseek-tools.js';
import { actor } from '../../../tests/support/actor-fixture.js';
/** 说话、点确认的账号（没登录时是 null） */
type Who = Parameters<AssistantManager['chat']>[2];
export const secret = fakeKey;
/** 用到才建的临时目录（不用就不在磁盘上留东西） */
const unusedDir = () => join(tmpdir(), 'erp-test-unused-' + randomUUID());
/** 空的运行日志：都指向临时目录里同一个不写的文件 */
const emptyRunLog = () => new RunLog(join(tmpdir(), 'erp-test-empty-run-log', 'run.log'));
/** 测试现建的识别导入总入口：助手的服务里按窄形状交，测试要拿它本身（建正式导入、关库） */
type TestImports = ReturnType<typeof testImports>;
/** 换掉只读工具的几样服务：识别导入给测试现建的总入口 */
type ServicesOverride = Partial<Omit<ToolServices, 'imports'>> & { imports?: TestImports };
/**
 * 助手只读工具要的服务（ToolServices 都必填）：只测业务工具时用这一套虚构的——AI 设置、出错记录、识别导入在内存里
 * （识别导入的目录用到才建；正式导入、到货识别跟着它），账号、机器人是空的，读登录记录会报错，本机运行，运行日志是空的，
 * 读代码限在程序目录，没有正在识别的任务，收件箱和助手建的一样。要测哪一样就在 over 里给真的。
 */
export function toolServices(store: Store, over: ServicesOverride = {}): ToolServices {
  const ai = over.ai ?? makeSettings();
  const imports = over.imports ?? testImports({ store, directory: unusedDir(), settings: ai, database: ':memory:' });
  const accounts = over.accounts ?? { listAccounts: () => [] };
  return {
    ai,
    accounts,
    loginRecords: () => {
      throw new Error('这个测试没给登录记录');
    },
    bots: { views: () => [] },
    deployment: null,
    registry: { view: () => ({ tools: [] }) },
    imports,
    execution: importForApp.execution(store, imports),
    receiptAi: imports.options.receiptAi,
    orderTasks: { running: new Set() },
    fromInbox: inboxForImport({ accounts, imports }),
    problems: new ProblemLog(),
    runLog: emptyRunLog(),
    source: { root: process.cwd(), denied: [] },
    ...over,
  };
}
/** 只测业务工具的工具外壳（AssistantTools），服务见 toolServices */
export const toolsOf = (store: Store, over: ServicesOverride = {}) => new AssistantTools(store, toolServices(store, over));
/** 直接调系统维护工具（tools/system.ts）时给的：业务库、一个还没有备份的备份目录 */
export function systemDeps(store: Store): SystemDeps {
  const dir = unusedDir();
  return { store, backingUp: false, backup: { dataDir: dir, backupRoot: join(dir, 'backups') } };
}
/** 直接调各业务域读写函数时的上下文 */
export function ctxOf(store: Store, over: ServicesOverride = {}): ToolContext {
  const services = toolServices(store, over),
    tools = new AssistantTools(store, services);
  return { store, services: tools.services, tools };
}

/**
 * 三个提示词模块各自的管理器（正式由装配经 promptPresets 打开）：给了的用给的，没给的现建在内存里，默认内容和正式的一样。
 * 现建的由调用方关（关了给的那几个也没关系：测试结束前不会再用）。
 */
export function promptTable(given: Partial<Record<PromptModuleId, PromptPresetManager>> = {}): Record<PromptModuleId, PromptPresetManager> {
  return {
    'sales-order': given['sales-order'] ?? new PromptPresetManager(':memory:', defaultPromptPreset),
    'supplier-delivery': given['supplier-delivery'] ?? new PromptPresetManager(':memory:', supplierDefaultPreset),
    assistant: given.assistant ?? new PromptPresetManager(':memory:', assistantDefaultPreset),
  };
}

/** 换掉建助手的几样依赖：提示词模块给管理器本身（测试要关库、挂设置页地址） */
type DepsOverride = Omit<Partial<AssistantDeps>, 'prompts' | 'imports' | 'execution' | 'receiptAi'> & {
  prompts?: Record<PromptModuleId, PromptPresetManager>;
  imports?: TestImports;
  receiptAi?: ReturnType<typeof importForApp.receiptAi>;
};

/**
 * 建助手要的全套依赖（AssistantDeps 都必填）：业务库、AI 设置给定，三个提示词模块、到货识别、识别导入和正式导入现建在内存里，
 * 只读工具的服务见 toolServices，备份目录、工具设置库都是用到才有的；over 换掉其中几样。close() 关掉现建的。
 * prompts 是三个提示词模块的管理器本身（挂设置页地址、关库要用；deps 里按助手要的 PromptPresets 交）。
 */
export function assistantDeps(store: Store, ai: AiSettingsManager, over: DepsOverride = {}) {
  const prompts = over.prompts ?? promptTable();
  const receiptAi = over.receiptAi ?? importForApp.receiptAi(store, ai, prompts['supplier-delivery']);
  const imports =
    over.imports ?? testImports({ store, directory: unusedDir(), settings: ai, promptPresets: prompts['sales-order'], receiptAi, database: ':memory:' });
  const { registry: _registry, orderTasks: _tasks, fromInbox: _inbox, ...services } = toolServices(store, { ai, imports });
  const dir = unusedDir();
  const execution = importForApp.execution(store, imports);
  const deps: AssistantDeps = {
    ...services,
    store,
    prompts,
    receiptAi,
    execution,
    backup: { dataDir: dir, backupRoot: join(dir, 'backups') },
    toolSettingsFile: ':memory:',
    ...over,
  };
  return {
    deps,
    prompts,
    /** 现建（或给）的识别导入总入口、正式导入本身（deps 里按助手要的窄形状交） */
    imports,
    execution,
    close() {
      if (!over.imports) imports.close();
      if (!over.prompts) for (const manager of Object.values(prompts)) manager.close();
      services.problems.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** 存好假密钥、接上假 DeepSeek 的设置管理器；chat 返回模型这一轮的回复（对象会被转成 JSON 正文）。 */
export function makeSettings(chat?: FakeChat) {
  return fakeAiSettings({ chat }).settings;
}
/**
 * 把助手问模型的那一步（settings.completeChatTools）换成测试给的函数，不经过假 DeepSeek 的 HTTP：
 * 函数拿到这次发给模型的消息和中止信号，返回脚本回答（{ message, toolCalls… }，见 fake-deepseek.ts）或抛错。
 */
export function scriptModel(
  settings: AiSettingsManager,
  next: (messages: ToolChatMessage[], signal?: AbortSignal) => unknown,
) {
  settings.completeChatTools = async (messages, tools, signal) => scriptedResult(await next(messages, signal), tools);
}

/** 推给页面的事件内容都是对象（进度、正文片段、工具、效果……） */
export const eventData = z.record(z.string(), z.unknown());

type FixtureOptions = {
  /** 不给就和真实的一样（写入只出确认卡片，等人点）；只测业务流程本身的测试用 autoConfirmAssistant（自动确认） */
  agent?: AgentOptions;
  budget?: Partial<AgentBudgetLimits>;
  /** 自己写模型替身（不用 replies 排队）；requests、calls() 只记 replies 那种 */
  chat?: FakeChat;
  /** 接在已有的库上（测重开库） */
  store?: Store;
  /** 在假 DeepSeek 前面插一层（自己造流、拦住请求） */
  wrap?: (t: AiTransport) => AiTransport;
  /** 假 DeepSeek 的联网搜索、读网页这类接口怎么回（对话和联网用的是同一个 AI 设置） */
  web?: Pick<FakeToolOptions, 'search' | 'pages'>;
  /** 换掉建助手的几样依赖（见 assistantDeps），比如要测的出错记录、备份目录 */
  deps?: DepsOverride;
};
/**
 * 助手夹具：假 DeepSeek（fake）按 replies 依次回答，排完了说一句默认的话；内存库、内存提示词库。
 * say(会话, 话, 附加字段?, 账号?) 发一句话，事件记进 events；restart() 模拟程序重启（同一个库上重新建一个助手）。
 */
export function assistantFixture(replies: unknown[] = [], options: FixtureOptions = {}) {
  const requests: ChatCall[] = [],
    events: [string, Record<string, unknown>][] = [];
  const { settings, fake } = fakeAiSettings({
    ...options.web,
    wrap: options.wrap,
    chat:
      options.chat ??
      ((body, call) => {
        requests.push(call);
        // 没给回答时：这一轮有调用没做成，替身就把服务器交给它的原因说出来（真模型会用自己的话转述）
        const failure = turnFailure(body);
        return replies.shift() || { message: failure ? '没做成：' + failure : '已查询到服务器实际结果。', toolCalls: [] };
      }),
  });
  const store = options.store ?? new Store(':memory:'),
    built = assistantDeps(store, settings, options.deps),
    prompts = built.prompts.assistant,
    opened: AssistantManager[] = [],
    open = () => {
      const opening = new AssistantManager(built.deps, { agent: options.agent, budget: options.budget });
      opened.push(opening);
      return opening;
    };
  let manager = open();
  return {
    store,
    settings,
    prompts,
    /** 建助手用的全套依赖（三个提示词模块的表、识别导入……） */
    deps: built.deps,
    /** 识别导入总入口、正式导入本身（deps 里按助手要的窄形状交；挂识别导入的地址要它们） */
    imports: built.imports,
    execution: built.execution,
    /** 三个提示词模块的管理器本身（挂设置页地址用；deps.prompts 是同一张表按助手要的形状给的） */
    promptModules: built.prompts,
    fake,
    replies,
    requests,
    events,
    get manager() {
      return manager;
    },
    /** 程序重启：同一个库上重新建一个助手（上一个不再用，可能还卡在半路） */
    restart() {
      manager = open();
    },
    calls: () => requests.length,
    input: (text: string, requestId: string, context?: unknown) => ({ requestId, text, context }),
    /** 发一句话，返回这一轮结束后的会话 */
    say: (threadId: string, text: string, extra: Record<string, unknown> = {}, who: Who = actor) =>
      manager.chat(threadId, { requestId: randomUUID(), text, ...extra }, who, 's', (e, d) => events.push([e, eventData.parse(d)]), () => who),
    close() {
      for (const m of opened) m.registry.close();
      built.close();
      store.close();
      settings.close();
    },
  };
}

/**
 * 开了自动确认的助手夹具：出了确认卡片立刻替人点确认（走和人点确认同一个执行函数；删除、清空照样只出卡片）。
 * 给只测业务流程本身的测试用；“不点确认就不落库”等界限集中在 modules/assistant/tests/assistant-boundaries.test.ts。
 */
export const autoConfirmAssistant = (replies: unknown[] = []) => assistantFixture(replies, { agent: { autoConfirm: true } });

/** 最后一条回复里的第 index 张卡片；没有就让测试失败 */
export function lastCard(view: ThreadView, index = 0) {
  const plan = view.messages.at(-1)?.plans?.[index];
  if (!plan) throw new Error(`最后一条回复里没有第 ${index + 1} 张卡片`);
  return plan;
}
const digestSchema = z.looseObject({ args: z.looseObject({ deletionDigest: z.string().optional() }).optional() });
/** 删除卡片上的删除摘要（确认删除时要原样交回）；别的卡片没有 */
export const cardDigest = (plan: PlanCard) => digestSchema.parse(plan).args?.deletionDigest;
/** 人在确认卡片上点确认：最后一条回复里的第 index 张卡片（默认第一张）。返回执行结果。 */
export async function confirmCard(f: { manager: AssistantManager }, view: ThreadView, index = 0, who: Who = actor, binding = 'session') {
  const plan = lastCard(view, index);
  const digest = cardDigest(plan);
  return f.manager.execute(plan.id, { acknowledged: true, ...(digest ? { deletionDigest: digest } : {}) }, who, binding);
}

// 下面几样给别的模块的测试直接造、核对助手的表（assistant_threads / assistant_runs / assistant_previews），不经对话
/** 直接造一个会话（document 默认空对象），返回会话编号 */
export function seedThread(store: Store, thread: { userId: string; id?: string; title?: string; at?: string }) {
  const id = thread.id ?? randomUUID(),
    at = thread.at ?? new Date().toISOString();
  store.db
    .prepare('INSERT INTO assistant_threads(id,user_id,title,created_at,updated_at,document) VALUES(?,?,?,?,?,?)')
    .run(id, thread.userId, thread.title ?? '虚构对话', at, at, '{}');
  return id;
}

/** 直接改会话标题（不动更新时间） */
export function renameThread(store: Store, id: string, title: string) {
  store.db.prepare('UPDATE assistant_threads SET title=? WHERE id=?').run(title, id);
}

/** 直接造一轮已结束的对话记录（state 如 completed、failed；document 是这一轮的明细，按 JSON 存） */
export function seedRun(store: Store, run: { threadId: string; userId: string; state: string; document?: unknown; at?: string }) {
  store.db
    .prepare('INSERT INTO assistant_runs(id,thread_id,user_id,state,created_at,document) VALUES(?,?,?,?,?,?)')
    .run(randomUUID(), run.threadId, run.userId, run.state, run.at ?? new Date().toISOString(), JSON.stringify(run.document ?? {}));
}

/** 对话记录（assistant_runs）全部列，按写入顺序 */
export const runRows = (store: Store) => many(store.db, tableRows.assistant_runs, 'SELECT * FROM assistant_runs ORDER BY rowid');

/** 确认卡片的预览（assistant_previews）全部列，按写入顺序；result 不是 null 的是已执行过的 */
export const previewRows = (store: Store) =>
  many(store.db, tableRows.assistant_previews, 'SELECT * FROM assistant_previews ORDER BY rowid');

// 下面几样给别的模块的测试直接造、核对消息、附件、待确认卡片和助手审计（assistant_messages / assistant_attachments /
// assistant_message_attachments / assistant_previews / assistant_audit），不经对话和上传
/** 直接存一张待确认的卡片（document 是 { plan, stamp } 这类内容，摘要按内容文字算；默认 10 分钟后过期），返回卡片编号 */
export function seedPreview(store: Store, preview: { threadId: string; userId: string; binding: string; document?: unknown; expiresAt?: number }) {
  const id = randomUUID(),
    document = JSON.stringify(preview.document ?? {});
  store.db
    .prepare('INSERT INTO assistant_previews(id,thread_id,user_id,session_binding,expires_at,digest,document,result) VALUES(?,?,?,?,?,?,?,NULL)')
    .run(id, preview.threadId, preview.userId, preview.binding, preview.expiresAt ?? Date.now() + 600000, createHash('sha256').update(document).digest('hex'), document);
  return id;
}

/** 直接存一个附件（bytes 给 null 是内容已清掉的；摘要按内容算，没内容时是虚构的 64 位十六进制），返回附件编号 */
export function seedAttachment(
  store: Store,
  file: { threadId: string; userId: string; name: string; mime: string; kind: 'image' | 'pdf' | 'office' | 'text'; size: number; bytes: Uint8Array | null; at?: string },
) {
  const id = randomUUID(),
    sha256 = file.bytes ? createHash('sha256').update(file.bytes).digest('hex') : 'f'.repeat(64);
  store.db
    .prepare(
      'INSERT INTO assistant_attachments(id,thread_id,user_id,upload_id,name,size,mime,kind,sha256,metadata,bytes,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    )
    .run(id, file.threadId, file.userId, randomUUID(), file.name, file.size, file.mime, file.kind, sha256, '{}', file.bytes, file.at ?? new Date().toISOString());
  return id;
}

/** 直接存一条消息（document 默认空对象），带上几个附件；返回消息编号 */
export function seedMessage(store: Store, message: { threadId: string; role: 'user' | 'assistant'; text: string; attachmentIds?: readonly string[] }) {
  const id = randomUUID();
  store.db
    .prepare('INSERT INTO assistant_messages(id,thread_id,role,text,document,created_at) VALUES(?,?,?,?,?,?)')
    .run(id, message.threadId, message.role, message.text, '{}', new Date().toISOString());
  for (const attachment of message.attachmentIds ?? [])
    store.db.prepare('INSERT INTO assistant_message_attachments(message_id,attachment_id) VALUES(?,?)').run(id, attachment);
  return id;
}

/** 一个会话的消息（assistant_messages）全部列，按先后；含界面上不显示的（如卡片作废的说明），document 是 JSON 文字 */
export const messageRows = (store: Store, threadId: string) =>
  many(store.db, tableRows.assistant_messages, 'SELECT * FROM assistant_messages WHERE thread_id=? ORDER BY seq', threadId);

/** 附件（assistant_attachments）除内容外的全部列，按上传先后；条数用 .length */
export const attachmentRows = (store: Store) => {
  const row = tableRows.assistant_attachments.omit({ bytes: true });
  return many(store.db, row, 'SELECT ' + Object.keys(row.shape).join(',') + ' FROM assistant_attachments ORDER BY seq');
};

/** 一个会话在会话、消息、附件、卡片、运行记录这几张表里还剩几行（删会话后核对清干净了） */
export function threadLeftovers(store: Store, threadId: string) {
  const left = (table: 'assistant_messages' | 'assistant_attachments' | 'assistant_previews' | 'assistant_runs') =>
    count(store.db, 'SELECT COUNT(*) FROM ' + table + ' WHERE thread_id=?', threadId);
  return {
    assistant_threads: count(store.db, 'SELECT COUNT(*) FROM assistant_threads WHERE id=?', threadId),
    assistant_messages: left('assistant_messages'),
    assistant_attachments: left('assistant_attachments'),
    assistant_previews: left('assistant_previews'),
    assistant_runs: left('assistant_runs'),
  };
}

/** 助手审计（assistant_audit）全部列，按编号；只要某个会话、某个工具的给条件。条数用 .length */
export function assistantAuditRows(store: Store, filter: { threadId?: string; tool?: string } = {}) {
  return many(store.db, tableRows.assistant_audit, 'SELECT * FROM assistant_audit ORDER BY id').filter(
    (r) => (filter.threadId === undefined || r.thread_id === filter.threadId) && (filter.tool === undefined || r.tool === filter.tool),
  );
}

/** 附件的本地原件没了（assistant_attachments.bytes 清成 NULL，附件那一行留着）：测“原件没了不重传” */
export function dropAttachmentBytes(store: Store, id: string) {
  store.db.prepare('UPDATE assistant_attachments SET bytes=NULL WHERE id=?').run(id);
}
