/**
 * 插座 inboxForAssistant：收件箱交给助手的。助手拿 tools 拼工具目录，cards 写确认卡片上的收件。
 * 收件箱只用基础：账号的读法、导入记录的读法、从收件新建订单都由助手拼目录时给（InboxToolNeeds），
 * 和页面的路由给的是同一种东西（形状在 inbox-needs.ts，两边共用）。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/inbox/tests/sockets/。
 */
import type { toolKit } from '../../../core/server/index.js';
import type { InboxAccounts, InboxImportLinks, InboxOrderTarget } from './inbox-needs.js';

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
  /** 收件文字给模型和卡片看的那一段（inbox.list 列表里给的同一段，前 200 字）：转进 AI 导入的卡片照这个写 */
  excerpt: (text: string | null | undefined) => string;
};
