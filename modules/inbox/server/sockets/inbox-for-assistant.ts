/**
 * 插座 inboxForAssistant：收件箱交给助手的。助手拿 tools 拼工具目录，cards 写确认卡片上的收件。
 * 收件箱只用基础：账号的读法、导入记录的读法、从收件新建订单都由助手拼目录时给（InboxToolNeeds），
 * 和页面的路由给的是同一种东西（router.ts 的 records、accounts、orders 也用这里的形状）。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/inbox/tests/sockets/。
 */
import type { Actor, toolKit } from '../../../core/server/index.js';
import type { InboxNewOrder } from '../../shared/inbox.js';

/** 一份识别工作区导入出的订单（识别导入的导入记录；订单永久删除了只剩单号） */
export type ImportedOrder = { orderId: number; orderNumber: string; archived: boolean; permanentlyDeleted?: boolean };
/** 转订单（AI）的收件和订单之间的关联，由识别导入按导入记录给（只读） */
export type InboxImportLinks = {
  /** 这几份工作区导入出的订单，按工作区编号；没导入过的不在里面 */
  importedOrders(workspaceIds: readonly string[]): ReadonlyMap<string, ImportedOrder>;
  /** 导入出这张订单的工作区编号 */
  importSources(orderId: number): readonly string[];
};
/** 账号的读法（账号模块出口的 AuthManager 就是它；由使用方给，收件箱不引账号模块） */
export type InboxAccounts = { listAccounts(): readonly { id: string; name: string }[] };
/**
 * 从收件新建订单用的订单保存入口（由使用方给，收件箱不引订单模块）。
 * 订单内容的校验、权限、请求号防重复和订单审计都归它管，收件箱只拿编号、单号和版本号。
 */
export type InboxOrderTarget = {
  create(order: Record<string, unknown>, actor: Actor): InboxNewOrder;
};
/**
 * 收件箱工具要使用方给的：accounts 账号的读法（处理人的编号换成名字）；inbox.records 导入记录的读法；
 * inbox.orders 从收件新建订单——input 建方案时把模型写的订单内容整理成新建订单的正文（不对就报错），create 确认后保存。
 */
export type InboxToolNeeds = {
  accounts: InboxAccounts;
  inbox: {
    records: InboxImportLinks;
    orders: InboxOrderTarget & { input(patch: Record<string, unknown>): Record<string, unknown> };
  };
};
/** 收件箱工具拿到的上下文 */
export type InboxToolContext = toolKit.ToolContext<InboxToolNeeds>;

export type InboxForAssistant = {
  /**
   * 收件箱的四条工具：inbox.list 只读；inbox.set_status、inbox.create_order 生成方案、确认后执行；
   * inbox.add 是流程类，出确认卡片，人点确认后按卡片存的参数执行（会话附件经这一轮会话的 open 读）
   */
  tools: readonly toolKit.ToolDefinition<InboxToolContext>[];
  /** 确认卡片上的收件（inbox） */
  cards: readonly toolKit.RecordCardKind<InboxToolContext>[];
};
