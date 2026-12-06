/**
 * 插座 inboxForAssistant：收件箱交给助手的。助手拿 tools 拼工具目录，cards 写确认卡片上的收件，
 * items 给识别导入的命令读收件、转进 AI 导入。
 * 收件箱只用基础：账号的读法、导入记录的读法、从收件新建订单都由助手拼目录时给（InboxToolNeeds、items 的 needs），
 * 和页面的路由给的是同一种东西（形状在 inbox-needs.ts，两边共用）。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/inbox/tests/sockets/。
 */
import type { Actor, Store, toolKit } from '../../../core/server/index.js';
import type { InboxItem } from '../../shared/index.js';
import type { InboxAccounts, InboxImportLinks, InboxImportUpload, InboxOrderTarget } from './inbox-needs.js';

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
  /**
   * 识别导入的命令要读、要转的收件（卡片上写的那条、转进 AI 导入）：和收件箱自己的工具、页面同一个服务。
   * records 导入记录的读法、accounts 账号的读法（处理人的编号换成名字）由助手给，和交给收件箱工具的是同一种
   */
  items: (
    store: Store,
    needs: { records: InboxImportLinks; accounts: InboxAccounts },
  ) => {
    /** 一条收件（视图和页面上看到的一样）；没有这条报 404 */
    get(id: number): InboxItem;
    /**
     * 转进 AI 导入（和页面“转订单”同一个服务，不识别）：要编辑权限，raw 是种类和打开时的版本号；
     * 已转过的回原来的识别工作区；imports 是识别导入总入口的上传和切换类型（助手给）
     */
    toImport(id: number, raw: unknown, actor: Actor, imports: InboxImportUpload): Promise<{ workspaceId: string }>;
  };
};
