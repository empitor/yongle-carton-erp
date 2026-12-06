/**
 * 插座 importForApp：识别导入交给装配的（服务端；页面那边的叫 importWebForApp，在 web/sockets/）。建识别导入总入口、正式导入、到货识别，
 * AI 导入和送货单原件的地址，收件箱要的导入记录读法。建出来的几样装配原样交给数据管理、收件箱和助手。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/import/tests/sockets/。
 *
 * Own 是识别导入自己的三样（总入口 imports：close() 关库、options.receiptAi 是建它时给的到货识别；正式导入 execution；
 * 到货识别 receiptAi），和建它们要的 AI 接入的两样（AI 设置 ai、一个提示词模块的管理器 prompts，装配从 AI 接入打开）。
 * 插座文件不引本模块的实现，这几样的类型写成类型参数，由实现标注时填上。
 */
import type { IncomingMessage } from 'node:http';
import type { Actor, RequestAuth, Store, route } from '../../../core/server/index.js';
import type { ImportWorkspaceView } from '../../shared/index.js';

/** 挂地址的路由（基础的 route 往里写的那种） */
type Router = Parameters<typeof route>[0];

/** 识别导入自己的几样和建它们要的 */
type Own = { imports: unknown; execution: unknown; receiptAi: unknown; ai: unknown; prompts: unknown };

/** 正式导入的记录读法（收件箱查转订单的收件建出的订单）：只读业务库，不用识别工作区 */
export type ImportRecords = {
  /** 这几份工作区导入出的订单，按工作区编号；没导入过的不在里面 */
  importedOrders: (workspaceIds: readonly string[]) => ReadonlyMap<string, NonNullable<ImportWorkspaceView['imported']>>;
  /** 导入出这张订单的工作区编号 */
  importSources: (orderId: number) => readonly string[];
};

export type ImportForApp<O extends Own> = {
  /** 识别工作区的默认目录：业务库目录下 ai-imports */
  defaultDirectory: () => string;
  /** 到货识别（送货单原件的 AI 识别）：订单识别和到货识别各用各的提示词模块 */
  receiptAi: (store: Store, ai: O['ai'], prompts: O['prompts']) => O['receiptAi'];
  /**
   * 建识别导入总入口：directory 是识别工作区、archiveDirectory 是正式导入的原件归档（跟着业务库目录），
   * prompts 是订单识别的提示词模块；到货识别用 receiptAi 这一个
   */
  open: (options: {
    directory: string;
    archiveDirectory: string;
    settings: O['ai'];
    promptPresets: O['prompts'];
    store: Store;
    receiptAi: O['receiptAi'];
  }) => O['imports'];
  /** 正式导入（识别结果确认后写进业务库的预览、执行） */
  execution: (store: Store, imports: O['imports']) => O['execution'];
  /**
   * AI 导入的地址，挂在 /api/ai/imports 下（写操作的业务编辑权限由装配在前面查）；operator 认出是谁。
   * business 是业务库和正式导入：不给 execution 时正式导入的预览、执行两条地址就没有
   */
  router: (
    imports: O['imports'],
    operator: (req: IncomingMessage) => Actor | null | undefined,
    business?: { store: Store; execution?: O['execution'] },
  ) => Router;
  /** 送货单原件和它的 AI 识别的地址，挂在 /api/flow 下（要挂在单据的 /:id 之前） */
  receiptRouter: (auth: RequestAuth | undefined, receiptAi: O['receiptAi']) => Router;
  /** 正式导入的记录读法：收件箱的地址要它 */
  importRecords: (store: Store) => ImportRecords;
};
