/**
 * 收件箱要使用方给的东西的形状（纯数据，不挂在哪个插座值上）：账号的读法、导入记录的读法、从收件新建订单的保存入口、
 * 转入 AI 导入用的上传和切换类型。
 * 页面的路由（router.ts，装配给）和交给助手的工具（插座 inboxForAssistant，助手给）要的是同一种东西，都按这里写。
 * 收件箱只用基础，不引账号、识别导入、订单模块。
 */
import type { Actor } from '../../../core/server/index.js';
import type { ConvertedKind } from '../../shared/index.js';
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
/** 转入后拿到的识别任务：收件箱只看编号、版本和识别类型（类型只拿来和要转的比，不管有哪几种） */
type ImportWorkspaceRef = { id: string; revision: number; mode: string };
/** 转入 AI 导入只用上传和切换类型（由使用方给识别导入总入口，收件箱不引识别导入） */
export type InboxImportUpload = {
  upload(
    buffer: Buffer,
    fileName: string,
    isolate?: boolean,
    mode?: ConvertedKind,
  ): Promise<{ workspace: ImportWorkspaceRef; duplicate?: boolean }>;
  setMode(id: string, raw: unknown): ImportWorkspaceRef;
};
