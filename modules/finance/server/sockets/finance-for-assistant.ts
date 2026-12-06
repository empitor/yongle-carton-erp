/**
 * 插座 financeForAssistant：财务交给助手的。助手拿 tools 拼工具目录，系统体检用另外三样。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/finance/tests/sockets/。
 */
import type { DatabaseSync } from 'node:sqlite';
import type { ProblemLog, Store, toolKit } from '../../../core/server/index.js';

/** 财务工具要用工具的一方给的服务：读之前补扫，读不出来的单据记进出错记录 */
export type FinanceToolContext = toolKit.ToolContext<{ problems: Pick<ProblemLog, 'record'> }>;

export type FinanceForAssistant = {
  /** 读财务的 8 条工具（finance.*）：只读；金额换成元，应收应付另带按单位汇总（中文叫法） */
  tools: readonly toolKit.ToolDefinition<FinanceToolContext>[];
  /** 库存和账面价值的对比：数量、金额、怪数三项差异，和没比全的原因；财务没启用、没算过成本时都是空的 */
  inventoryBook: (store: Store) => {
    bookQuantity: string[];
    bookValue: string[];
    bookOddities: string[];
    bookUnfinished: string[];
  };
  /** 补扫的自检：只对照改过的来源和全量对照不一样的，报出是哪几张（种类和单号）并改回全量对照；一样是空的 */
  sourceScan: (db: DatabaseSync) => string[];
  /** 内容读不出来、没有同步进财务的来源（种类和单号，不带内部编号） */
  unreadableSources: (db: DatabaseSync) => string[];
};
