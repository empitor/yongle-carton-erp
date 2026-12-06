/**
 * 插座 overviewForAssistant：业务总览交给助手的。助手拿 tools 拼工具目录，确认卡片上把引用换成名称用 historyRefs。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/overview/tests/sockets/。
 */
import type { Store, toolKit } from '../../../core/server/index.js';
import type { HistoryRefs } from '../../shared/index.js';

export type OverviewForAssistant = {
  /** 2 条只读工具：history.records（修改历史和关联记录）、overview.get（经营概况，和经营概况页同一个口径） */
  tools: readonly toolKit.ToolDefinition<toolKit.ToolContext>[];
  /** 修改历史、卡片里引用到的客户、产品、订单、单据……按表一次查齐换成名称或单号；self 是这条记录自己 */
  historyRefs: (store: Store, details: unknown[], self?: { module: string; id: number }) => HistoryRefs;
};
