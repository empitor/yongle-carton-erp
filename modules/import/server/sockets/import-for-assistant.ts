/**
 * 插座 importForAssistant：识别导入交给助手的 12 条命令（订单导入 order_import.* 和到货识别 arrival.recognize），
 * 和助手要用的识别任务读法（卡片名单判断“是不是这次对话交来的”、会话页的任务视图）、会话里正在识别的任务，
 * 正式导入的记录读法（形状在 import-records.ts）、读附件时把原文件变成对话内容块的做法。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/import/tests/sockets/。
 *
 * Own 是识别导入自己的几样：装配建的识别导入总入口、正式导入、到货识别（建助手时给的 imports、execution、receiptAi，
 * 助手原样转交），和这一轮记模型用量的 onUsage（类型跟着识别导入调模型的写法）。插座文件不引本模块的实现，
 * 这几样的类型写成类型参数，由实现标注时填上；别的服务写在 ImportNeeds 里。
 */
import type { AiSettings, ChatPart } from '../../../ai/server/index.js';
import type { AiProgress } from '../../../ai/shared/index.js';
import type { Actor, Store, toolKit } from '../../../core/server/index.js';
import type { ImportPreview, RecognitionMode } from '../../shared/index.js';
import type { ImportRecords } from './import-records.js';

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
