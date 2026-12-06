import { rows } from '../schema/rows.js';
// 助手的总装配：用建助手时一次给全的依赖（AssistantDeps）建好各个部件（工具、注册表、附件、会话记录、确认卡片、看页面），
// 对外给出会话的增删查、一轮对话（chat，各阶段在 chat/ 下）、确认卡片的改选、确认和拒绝。
import { randomUUID } from 'node:crypto';
import type { Actor, Store } from '../../core/server/index.js';
import { AppError, many, requireSignedIn, viaEntry } from '../../core/server/index.js';
import { AUDIT_SOURCE } from '../../core/shared/index.js';
import type { AiSettingsManager, PromptPresetManager } from '../../ai/server/index.js';
import { importForAssistant } from '../../import/server/index.js';
import type { PromptModuleId } from '../../ai/shared/index.js';
import { inboxForAssistant } from '../../inbox/server/index.js';
import { inboxService, type ToolServices } from './tools/context.js';
import { conversationSlot } from './conversation-slots.js';
import { agentBudgetConfig, type AgentBudgetLimits } from './budget.js';
import { AssistantPromptEdit } from './prompt-edit.js';
import { AssistantConversations } from './conversation.js';
import { flushRemoteDeletions, remoteDeletionUsers } from './remote-files.js';
import { purgeRemovedAccounts } from './account-cleanup.js';
import { AssistantPreviews } from './previews.js';
import { AssistantPageBridge } from './page-bridge.js';
import { AssistantTools } from './tools.js';
import { AssistantAttachments } from './attachments.js';
import { AssistantToolRegistry } from './tool-registry.js';
import { AssistantExtraTools } from './extra-tools.js';
import type { BackupSettings } from './tools/system.js';
import { openRun } from './chat/open-run.js';
import { askModel } from './chat/model-round.js';
import { runToolCalls } from './chat/tool-step.js';
import { noteSaid } from './chat/turn-trail.js';
import { closeRun, failRun, finishRun, recoverRuns } from './chat/finish-run.js';
import { thinkingLevel } from './chat/thinking.js';
import { agentConfig, type AgentConfig, type AgentOptions } from './chat/agent-config.js';
import { WORKFLOW_WRITES } from './chat/workflow-cards.js';
import { threadView } from './thread-view.js';
import type { AssistantStateView, ThreadView } from '../shared/index.js';

/** 会话清单的一行 */
const recentThread = rows.assistant_threads.pick({ id: true, title: true }).extend({ updatedAt: rows.assistant_threads.shape.updated_at });
/**
 * 一轮对话这个请求自己的东西（chat 的最后几个参数）：推给页面的事件、现在登录的是谁（中途换了人、改了权限就停）、
 * proxy（从公网域名进来：只能在服务器本机做的操作，一键清空，生成方案时就说明）。
 */
type ChatLive = [emit: (event: string, data: unknown) => void, liveActor: () => Actor | null, options?: { proxy?: boolean }];

/**
 * 助手要用的别的模块的东西，建助手时一次给全（装配在 server/index.ts），缺一样编译不过：
 * 业务库、AI 设置、三个提示词模块的管理器（同一张表也用来挂提示词设置页的地址，助手自己的人设是 prompts.assistant）、
 * 备份目录、助手工具设置库的文件，以及工具要用的服务（tools/context.ts 的 ToolServices：账号、登录记录、机器人、部署方式、
 * 出错记录、运行日志、读代码的范围，识别导入和它的正式导入、到货识别；工具注册表、正在识别的任务、给识别导入的收件箱是助手自己建的，
 * 模型用量每一轮给）。账号清单另给每日清理认出已删的账号（purgeRemovedAccounts）。
 */
export type AssistantDeps = Omit<ToolServices, 'registry' | 'orderTasks' | 'fromInbox' | 'onUsage'> & {
  store: Store;
  prompts: Record<PromptModuleId, PromptPresetManager>;
  backup: BackupSettings;
  toolSettingsFile: string;
};

/**
 * 识别导入的命令用的收件箱（转进 AI 导入、卡片上写的那条）：和助手自己的收件箱命令同一个建法（tools/context.ts 的 inboxService）；
 * 卡片上的文字由收件箱截（inboxForAssistant.excerpt）
 */
export const inboxForImport = (services: Pick<ToolServices, 'accounts' | 'imports'>): ToolServices['fromInbox'] => ({
  item: (store, id) => {
    const { fileName, text } = inboxService(store, services.accounts).get(id);
    return { fileName, excerpt: inboxForAssistant.excerpt(text) };
  },
  toImport: (store, id, raw, actor) => inboxService(store, services.accounts).toImport(id, raw, actor, services.imports),
});

export class AssistantManager {
  readonly pageBridge = new AssistantPageBridge();
  readonly store: Store;
  readonly settings: AiSettingsManager;
  /** 助手自己的人设（提示词模块 assistant） */
  readonly prompts: PromptPresetManager;
  readonly budgetLimits: AgentBudgetLimits;
  readonly agent: AgentConfig;
  readonly tools: AssistantTools;
  readonly attachments: AssistantAttachments;
  readonly registry: AssistantToolRegistry;
  readonly promptEdit: AssistantPromptEdit;
  readonly extras: AssistantExtraTools;
  readonly previews: AssistantPreviews;
  readonly conversations: AssistantConversations;
  /** 账号库里现有的账号（每日清理据此清掉已删账号在助手里的东西；读收件时处理人编号换成名字） */
  readonly accounts: AssistantDeps['accounts'];
  /** 工具拿到的服务（tools/context.ts 的 ToolServices）：会话里的识别任务视图也按它读 */
  private readonly services: ToolServices;
  isBusy(id: string) {
    return this.conversations.busy.has(id);
  }
  constructor(
    deps: AssistantDeps,
    options: {
      budget?: Partial<AgentBudgetLimits>;
      /** 测试用的自动确认、会话上下文的数（chat/agent-config.ts） */
      agent?: AgentOptions;
    } = {},
  ) {
    const { store, prompts, backup, toolSettingsFile, ...services } = deps;
    this.store = store;
    this.settings = services.ai;
    this.prompts = prompts.assistant;
    this.agent = agentConfig(options.agent);
    this.budgetLimits = agentBudgetConfig(options.budget);
    this.accounts = services.accounts;
    this.registry = new AssistantToolRegistry(store, toolSettingsFile);
    this.services = {
      ...services,
      registry: this.registry,
      orderTasks: importForAssistant.orderTasks(),
      fromInbox: inboxForImport(services),
    };
    this.tools = new AssistantTools(store, this.services);
    this.promptEdit = new AssistantPromptEdit(store, prompts);
    this.attachments = new AssistantAttachments(store);
    this.extras = new AssistantExtraTools({ store, backup });
    this.conversations = new AssistantConversations(store, this.attachments);
    // 流程类卡片确认后的执行（登记成出卡片的，工具定义上的 confirmed）：这时没有正在进行的对话，
    // 现建一份流程上下文（不发页面事件、不能中途停）
    this.previews = new AssistantPreviews(store, this.tools, this.registry, this.conversations, (plan, actor, _binding, threadId, previewId) => {
      const entry = WORKFLOW_WRITES[plan.tool];
      const confirmed = entry && !('planned' in entry) ? this.tools.confirmed(plan.tool) : undefined;
      if (!confirmed) throw new AppError('这类方案不能这样执行。', 409);
      const files = this.attachments.select(threadId, [], true, actor);
      const check = () => actor;
      return confirmed(
        this.tools.inConversation(this, {
          threadId,
          requestId: previewId,
          page: '',
          files,
          open: (attachmentId) => this.attachments.pick(files, attachmentId, check),
          slot: conversationSlot(store, threadId, actor, check),
          check,
          signal: new AbortController().signal,
          emit: () => {},
        }),
        plan.args,
      );
    });
    recoverRuns(store, this.conversations, this.previews);
  }
  /** 语音走 DeepSeek：填了密钥才能用。 */
  speechAvailable() {
    return this.settings.status().ready;
  }
  state(who: Actor | null | undefined): AssistantStateView {
    const actor = requireSignedIn(who);
    return {
      speechAvailable: this.speechAvailable(),
      // 思考档位按账号存，聊天时带 thinking 改
      thinking: thinkingLevel(this.registry, actor),
      ai: this.settings.status(),
      tools: this.registry.view(actor).tools,
      threads: many(
        this.store.db,
        recentThread,
        'SELECT id,title,updated_at AS updatedAt FROM assistant_threads WHERE user_id=? ORDER BY updated_at DESC LIMIT 100',
        actor.id,
      ),
    };
  }
  create(who: Actor | null | undefined) {
    const actor = requireSignedIn(who),
      id = randomUUID(),
      now = new Date().toISOString();
    this.store.db
      .prepare('INSERT INTO assistant_threads(id,user_id,title,document,created_at,updated_at) VALUES(?,?,?,?,?,?)')
      .run(id, actor.id, '新会话', '{}', now, now);
    return this.view(id, actor);
  }
  view(id: string, who: Actor | null | undefined): ThreadView {
    return threadView(this, id, requireSignedIn(who));
  }
  /** 会话里的识别任务（识别导入的 taskView，按会话的主人读会话里存的那一格；只读） */
  workflowView(id: string, actor: Actor) {
    return importForAssistant.taskView(this.services, conversationSlot(this.store, id, actor, () => actor));
  }
  clear(id: string, who: Actor | null | undefined) {
    const actor = requireSignedIn(who);
    this.conversations.clear(id, actor);
    void this.deleteRemoteFiles(actor);
    return this.view(id, actor);
  }
  removeThread(id: string, who: Actor | null | undefined) {
    const actor = requireSignedIn(who);
    this.conversations.removeThread(id, actor);
    void this.deleteRemoteFiles(actor);
  }
  /** 删一份附件：本地删掉，传到 DeepSeek 的那份跟着删。 */
  removeAttachment(id: string, who: Actor | null | undefined) {
    const removed = this.attachments.remove(id, who);
    void this.deleteRemoteFiles(requireSignedIn(who));
    return removed;
  }
  private remoteDeletion: Promise<unknown> = Promise.resolve();
  /**
   * 把这个账号记下了、还没删成的 DeepSeek 文件都删一遍（remote-files.ts）：删附件、清空会话、删会话之后，和每一轮对话开头各调一次；
   * 一个一个排着来（返回的 Promise 兑现时，排在前面的也都办完了），调不通的留着下次再试，不抛错。
   */
  deleteRemoteFiles(actor: Actor) {
    return this.queueRemoteFlush([actor.id]);
  }
  private queueRemoteFlush(userIds: readonly string[]) {
    return (this.remoteDeletion = this.remoteDeletion.then(async () => {
      for (const userId of userIds)
        await flushRemoteDeletions(this.store, userId, (fileId) => this.settings.deleteFile(fileId)).catch(() => undefined);
    }));
  }
  /**
   * 每日清理调：账号库里已经没有的账号，清掉他在助手里的对话、附件、记忆、设置（account-cleanup.ts），返回清了几个账号；
   * 已删账号传到 DeepSeek 还没删成的文件（这次记下的和以前没删成的）排队去删，清理本身出错（快照拍不成）也照样排，删不成下次再试。
   * 账号清单是空的不清：在用的系统账号库不会是空的，空的多半是账号库换了或读错了，这时清就是清掉所有人的。
   */
  purgeRemovedAccounts() {
    const live = new Set(this.accounts.listAccounts().map((a) => a.id));
    if (!live.size) {
      console.warn('[助手] 账号清单是空的（账号库可能换过或读错了），这次不清已删账号的助手数据。');
      return 0;
    }
    try {
      return purgeRemovedAccounts(
        this.store,
        this.registry.memory,
        this.registry.accountSettings,
        live,
        new Set(this.conversations.busy.keys()),
      );
    } finally {
      void this.queueRemoteFlush(remoteDeletionUsers(this.store).filter((userId) => !live.has(userId)));
    }
  }
  cancel(id: string, who: Actor | null | undefined) {
    const actor = requireSignedIn(who);
    this.conversations.thread(id, actor);
    this.conversations.busy.get(id)?.abort();
  }
  /**
   * 一轮对话：把话和工具发给模型 → 执行它调的工具 → 结果原样还给它 → 它不再调工具时，正文原样给人。
   * 开头在 open-run，问模型在 model-round，执行工具在 tool-step，收尾在 finish-run。
   * 一轮最多问模型 maxSteps 次、最多执行 maxSteps 个命令（同一个数）；到了上限再问最后一次、不许调工具，让它自己说明做到哪、卡在哪。
   * openRun 出错时还没开始回复，不进下面的收尾。
   */
  async chat(
    id: string,
    raw: unknown,
    who: Actor | null | undefined,
    binding: string,
    ...live: ChatLive
  ): Promise<ThreadView> {
    const [emit, liveActor, options = {}] = live;
    // 助手这个入口：这一轮办的事审计都记成“助手”（工具拿到的账号都从这里和 liveActor 来）
    const opened = openRun(this, {
      id,
      raw,
      actor: viaEntry(requireSignedIn(who), AUDIT_SOURCE.assistant),
      binding,
      emit,
      liveActor: () => viaEntry(liveActor(), AUDIT_SOURCE.assistant),
      options,
    });
    if ('replayed' in opened) return opened.replayed;
    // 上次没删成的 DeepSeek 文件（当时接口调不通）、聊天里确认删掉的会话带的文件：这时再试一次，不等它
    void this.deleteRemoteFiles(opened.actor);
    const run = opened;
    try {
      const { maxSteps } = this.budgetLimits;
      for (let step = 0; step < maxSteps && run.facts.tools.length < maxSteps; step++) {
        const reply = await askModel(this, run, step);
        if (!reply.calls.length && !reply.note) return finishRun(this, run, reply, false);
        // 调命令前先说的话：页面上留着，不让下一次回复的字冲掉
        noteSaid(this, run, reply);
        await runToolCalls(this, run, reply);
      }
      return finishRun(this, run, await askModel(this, run, maxSteps, true), true);
    } catch (e) {
      return failRun(this, run, e);
    } finally {
      closeRun(this, run);
    }
  }
  /** 人在删除确认卡片上改“库存怎么处理”，规则见 previews.ts。 */
  changeDeletionPolicy(id: string, raw: unknown, who: Actor | null | undefined, binding: string) {
    return this.previews.changeDeletionPolicy(id, raw, who, binding);
  }
  /** 人在确认卡片上点“确认执行”，规则见 previews.ts 的 commit。review 由聊天接口填：是否从代理入口进来、是否已核验本人密码。 */
  execute(
    id: string,
    raw: unknown,
    who: Actor | null | undefined,
    binding: string,
    review: { proxy?: boolean; passwordVerified?: boolean } = {},
  ) {
    return this.previews.commit(id, raw, viaEntry(who, AUDIT_SOURCE.assistant), binding, review);
  }
  /** 人在确认卡片上点“不执行”：方案作废。 */
  reject(id: string, who: Actor | null | undefined, binding: string) {
    return this.previews.reject(id, who, binding);
  }
}
