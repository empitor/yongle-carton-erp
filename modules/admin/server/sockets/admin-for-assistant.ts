/**
 * 插座 adminForAssistant：数据管理交给助手的。助手拿 tools 拼工具目录（查记录、改记录的 records.* 7 条，
 * 本机数据管理的 management.* 5 条和清空预览 management.reset_preview）；记录模块对照、页面上正在看的记录、
 * 删除方案换“库存怎么处理”、识别工作区哪几种动作算删除、从收件新建订单用另外几样。实现（server/index.ts）标注这个类型；验收测试在 modules/admin/tests/sockets/。
 *
 * Own 是数据管理自己的几样（识别导入总入口 imports，识别工作区的命令和一键清空用；建助手时给的，助手原样转交）：
 * 插座文件不引本模块的实现，类型写成类型参数，由实现标注时填上。
 */
import type { Actor, Store, toolKit } from '../../../core/server/index.js';
import type { flowForAdmin } from '../../../flow/server/index.js';
import type { lifecycleReads } from '../../../lifecycle/shared/index.js';
import type { salesForAdmin } from '../../../sales/server/index.js';
import type { z } from 'zod';
import type { workspaceCommandSchema } from '../../shared/index.js';
import type { RecordKind, RecordModule, recordModules, StockKind } from '../../shared/record-modules.js';

/**
 * 命令要工具的一方给的服务：Own 加上业务总览的“查删改影响”（management.context 用，
 * 和记录详情的“关联和影响”同一份；助手从插座 overviewForAssistant 取来放进去）
 */
export type AdminNeeds<Own> = Own & {
  recordContext: (store: Store, module: RecordKinds[number], id: number, who: Actor) => unknown;
};

/** 全站记录种类（单据流转经插座 flowForAdmin 交来） */
type RecordKinds = (typeof flowForAdmin)['recordKinds'];
/** 存好的订单（带发货进度）：客户产品订单的记录适配存订单交回的那份（插座 salesForAdmin） */
type SavedOrder = ReturnType<ReturnType<(typeof salesForAdmin)['recordAdapters']>['records']['orders']['save']>;

/** 记录在页面上的链接要用的几项 */
type Linkable = { id: number | string; archived?: boolean; name?: string; number?: string };

export type AdminForAssistant<Own> = {
  /** 13 条：records.*（查、汇总、读一条、新建修改、删除、归档恢复单条和批量）、management.*（删除预览、识别工作区、通用改数据、一键清空、查删改影响）、清空预览 */
  tools: readonly toolKit.ToolDefinition<toolKit.ToolContext<AdminNeeds<Own>>>[];
  /** 记录模块（records.* 的 module）和全站记录种类的对照 */
  recordModules: {
    /** 全部记录模块，顺序就是给模型看的顺序 */
    names: typeof recordModules;
    isModule: (v: unknown) => v is RecordModule;
    /** 模块对应的全站记录种类 */
    recordKindOf: (module: RecordModule) => RecordKind;
    /** 库存品模块是原材料还是成品；别的模块没有 */
    stockKindOf: (module: RecordModule) => StockKind | undefined;
    /** 页面能报的全站记录种类（页面上正在看的那条记录） */
    pageKinds: RecordKinds;
    /**
     * 页面报的全站记录种类和编号换成记录模块：库存品按这一条是原材料还是成品分；
     * 不认识的种类、已经不在的库存品是 undefined
     */
    moduleOfPage: (store: Store, record: string, id: number) => RecordModule | undefined;
    /** 有专门页面的模块：模块名 → 页面地址（助手按模块名打开页面），没有专门页面的不在里面 */
    pages: Readonly<Record<string, string>>;
  };
  /** 记录在页面上的链接：直接打开那一条（已归档的也一样）；供应商页按名称搜 */
  recordLink: (module: RecordModule, row: Linkable) => string;
  /**
   * 删除方案（records.delete）换一种“库存怎么处理”：删的还是原方案那几条，按新选项重新预览，换上新的范围摘要、请求编号、
   * 标题和库存说法。能不能换（权限、是不是删除方案）由助手先判断
   */
  withInventoryPolicy: (
    store: Store,
    plan: toolKit.ToolPlan,
    inventoryPolicy: (typeof lifecycleReads.inventoryPolicies)[number],
    actor: Actor,
  ) => toolKit.ToolPlan;
  /**
   * 识别工作区的命令（management.workspaces）里哪几种动作是删除（原件、识别结果一起删，找不回）：叫法归数据管理；
   * 删除要出卡片、要密码、只限本机这几条界限由助手按它判断
   */
  workspaceDeletes: readonly z.output<typeof workspaceCommandSchema>['action'][];
  /** 新建订单（从收件新建订单用）：和 records.propose_save 新建订单同一套核对和补全、同一个保存入口（来源记成人核对过的助手） */
  newOrder: {
    input: (patch: Record<string, unknown>) => Record<string, unknown>;
    create: (store: Store, order: Record<string, unknown>, actor: Actor) => SavedOrder;
  };
};
