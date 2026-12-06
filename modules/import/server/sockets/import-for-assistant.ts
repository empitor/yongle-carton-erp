/**
 * 插座 importForAssistant：识别导入交给助手的 12 条命令（订单导入 order_import.* 和到货识别 arrival.recognize），
 * 和助手要用的识别任务读法（卡片名单判断“是不是这次对话交来的”、会话页的任务视图）、会话里正在识别的任务，
 * 正式导入的记录读法（形状在 import-records.ts）、读附件时把原文件变成对话内容块的做法。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/import/tests/sockets/。
 *
 * Own 是识别导入自己的几样：装配建的识别导入总入口、正式导入、到货识别（建助手时给的 imports、execution、receiptAi，
 * 助手原样转交），和这一轮记模型用量的 onUsage，由实现标注时填上，只填下面几种窄形状（ImportWorkspaces、ImportExecution、
 * ArrivalRecognition：命令真在用的成员）；别的服务写在 ImportNeeds 里。
 */
import type { AiSettings, ChatPart, ProviderTokenUsage } from '../../../ai/server/index.js';
import type { AiProgress, AiStatus } from '../../../ai/shared/index.js';
import type { Actor, Store, toolKit } from '../../../core/server/index.js';
import type {
  ArchivedWorkspace,
  ArrivalSource,
  ImportPreview,
  ImportReceipt,
  ImportsApi,
  ImportWorkspaceView,
  RecognitionMode,
  WorkspaceSummary,
} from '../../shared/index.js';
import type { ImportRecords } from './import-records.js';

/**
 * 识别导入总入口里命令用的（装配建的总入口就是它）：读、上传、识别、改、映射、撤销一份识别工作区，列表和状态，到货识别要的原件和关联、记失败；
 * 另有助手自己读失败记录用的 failures
 */
export type ImportWorkspaces = {
  get(id: string): ImportWorkspaceView;
  /** 这份正在识别或提交 */
  isBusy(id: string): boolean;
  /** 存一份原件建工作区（isolate：同一原件也另建一份） */
  upload(
    buffer: Buffer,
    fileName: string,
    isolate?: boolean,
    mode?: RecognitionMode,
  ): Promise<{ workspace: ImportWorkspaceView; duplicate: boolean }>;
  /** 换识别类型（订单、到货单） */
  setMode(id: string, raw: unknown): ImportWorkspaceView;
  analyze(
    id: string,
    raw: unknown,
    onProgress?: (event: AiProgress) => void,
    actor?: { id: string; name: string } | null,
    onUsage?: (usage: ProviderTokenUsage) => void,
  ): Promise<ImportWorkspaceView>;
  /** 停掉这份正在进行的识别 */
  abortRequest(id: string): void;
  edit(id: string, raw: unknown, origin?: 'manual' | 'ai', who?: Actor | null): ImportWorkspaceView;
  mapping(id: string, raw: unknown, who?: Actor | null): ImportWorkspaceView;
  undo(id: string, raw: unknown, who?: Actor | null): ImportWorkspaceView;
  /** 在用的、归档的识别文件 */
  workspaceLists(): { active: WorkspaceSummary[]; archived: ArchivedWorkspace[] };
  /** AI 状态和在用的识别文件（含识别任务的状态） */
  status(): { ai: AiStatus; workspaces: WorkspaceSummary[] };
  /** 读原件并核对哈希 */
  original(id: string): Promise<{ bytes: Buffer; fileName: string }>;
  /** 关联到货单和到货原件 */
  linkArrival(id: string, raw: unknown): ImportWorkspaceView;
  /** 一页识别失败记录（和接口 GET /ai/imports/diagnostics 同一种）：命令不用，助手自己读失败记录的工具（ai-status）用 */
  failures(workspaceId?: string, offset?: number): ImportsApi['GET /ai/imports/diagnostics']['response'];
  /** 记一条识别失败进错误档案，回记录编号 */
  recordFailure(
    error: unknown,
    workspace: ImportWorkspaceView,
    context: { operation: 'analyze'; stream?: boolean; stage?: string; startedAt?: number; actor?: { id: string; name: string } | null },
  ): string;
};
/** 正式导入里命令用的：预览、提交、读回执 */
export type ImportExecution = {
  preview(id: string, raw: unknown, who: Actor | null | undefined): Promise<ImportPreview>;
  execute(id: string, raw: unknown, who: Actor | null | undefined, recheck?: () => Actor | null): Promise<ImportReceipt>;
  receipt(id: string, who: Actor): ImportReceipt | null;
};
/** 到货识别里命令用的：业务库、AI 设置的状态、存到货原件、识别、停 */
export type ArrivalRecognition = {
  readonly store: Store;
  readonly settings: { status(): AiStatus };
  upload(bytes: Buffer, name: string, who: Actor | null | undefined): ArrivalSource;
  analyze(id: string, raw: unknown, who: Actor | null | undefined, onProgress?: (v: AiProgress) => void): Promise<ArrivalSource>;
  abort(id: string): void;
};

/** 这个进程里正在识别的任务（任务编号）：读视图时据此认出“上次识别已中断” */
export type OrderTasks = { running: Set<string> };

/** 收件箱：收件箱还没有给识别导入的插座，由助手拿建助手时给的账号读法建好收件箱服务再给 */
export type InboxForImport = {
  /** 卡片上写的那条收件：文件名、收件箱截好的那段文字（截多少由收件箱定，这边照写） */
  item: (store: Store, id: number) => { fileName: string | null; excerpt: string };
  /** 转进 AI 导入（和页面“转订单”同一个服务，不识别），回识别工作区编号 */
  toImport: (
    store: Store,
    id: number,
    raw: { kind: RecognitionMode; expectedVersion: number },
    actor: Actor,
  ) => Promise<{ workspaceId: string }>;
};

/**
 * 命令推给页面的事件（助手一轮回复的事件里的几种，emit 由助手给、按它的事件表收紧）：识别进度；
 * 导入了订单（刷新、带上订单页地址），识别任务变了（跟着刷新识别工作区，开始识别时打开它）
 */
export type ImportEvents = {
  progress: AiProgress;
  effect:
    | { type: 'business'; url: string; workspaceId: string }
    | { type: 'navigate' | 'workspace'; url: string; workspaceId: string; taskId: string; state: string };
};

/** 命令要用工具的一方给的服务 */
export type ImportNeeds<Own> = Own & { orderTasks: OrderTasks; fromInbox: InboxForImport };

/**
 * 一份识别任务给页面和模型看的样子：存下来的任务去掉只给服务器核对用的那份；正式导入过的、原工作区没了的、
 * 识别中断的照现在的情况写（state 另有 interrupted、missing）。
 */
export type OrderTaskView = {
  id: string;
  workspaceId: string;
  fileName: string;
  fileHash: string;
  state: string;
  updatedAt: string;
  error?: string;
  attachmentId?: string;
  fromInbox?: true;
  recognitionRequest?: string;
  focusLine?: number;
  preview?: ImportPreview;
  previewRequest?: string;
  previewRevision?: number;
  result?: { orderId: number; orderNumber: string };
};

export type ImportForAssistant<Own> = {
  /** 12 条命令：订单导入按流程先后，最后是到货识别；都是流程类，哪次直接执行、哪次出卡片由助手的名单定 */
  tools: readonly toolKit.ToolDefinition<
    toolKit.ToolContext<ImportNeeds<Own>>,
    toolKit.InConversation<toolKit.ToolContext<ImportNeeds<Own>>, ImportEvents>
  >[];
  /** 建一份空的“正在识别的任务”：助手建一次，放进 services 的 orderTasks */
  orderTasks: () => OrderTasks;
  /**
   * 这份识别任务（taskId 不给是当前任务）是不是这次对话里用户自己交来的：上传后识别的、从收件箱转来的算，
   * 关联进来的别的工作区不算。要编辑权限；会话里没有这份任务时报错。
   */
  ownTask: (conversation: toolKit.ToolConversation, taskId?: string) => boolean;
  /** 会话页的识别任务和当前是哪一份（slot：这个会话的格子，只读） */
  taskView: (
    services: ImportNeeds<Own>,
    slot: (name: string) => Pick<toolKit.ToolSlot, 'where' | 'read'>,
  ) => { activeId?: string; tasks: OrderTaskView[] };
  /** 正式导入的记录读法：助手交给收件箱的工具、建识别导入命令要的收件时用（和 importForApp 交给装配的同一种） */
  importRecords: (store: Store) => ImportRecords;
  /**
   * 几份原文件变成对话里的内容块交给 job（每份一组，顺序和传进来的一样）：图片原图内联，别的按识别导入的规则经 ai 上传，
   * 外发前每份先过安全检查；和识别导入自己读原件是同一处。助手读附件用（ai 换成自己留 7 天、不删的上传）
   */
  withSourceParts: <T>(
    ai: Pick<AiSettings, 'withUploadedFiles'>,
    files: { name: string; data: Buffer }[],
    job: (parts: ChatPart[][]) => Promise<T>,
    signal?: AbortSignal,
  ) => Promise<T>;
};
