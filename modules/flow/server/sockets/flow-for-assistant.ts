/**
 * 插座 flowForAssistant：单据流转交给助手的。助手拿 tools 拼工具目录，按状态筛单据、更正卡片的几行用另外三样。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/flow/tests/sockets/。
 */
import type { toolKit } from '../../../core/server/index.js';
import type { FlowKind, flowStatusText } from '../../shared/index.js';

/** 单据流转的工具不要用工具的一方给的服务：业务库和外壳就够，服务按库现建 */
export type FlowToolContext = toolKit.ToolContext;

export type FlowForAssistant = {
  /**
   * 19 条：到货记录和采购退货（arrival.records、purchase_return.*）、三种更正（arrival/delivery/production.correct）、
   * 仓库日台账和单据办事（flow.*、delivery.mark_delivered）、成品批次和盘点出入库（inventory.*）、送货和生产试算（delivery.plan、production.plan）
   */
  tools: readonly toolKit.ToolDefinition<FlowToolContext>[];
  /** 单据按界面叫法筛状态（和列表的状态筛选同一个比法）；没给状态都算对上 */
  matchesFlowStatus: (row: Omit<Parameters<typeof flowStatusText>[0], 'kind'>, kind: FlowKind, status: string) => boolean;
  /** 人说的旧叫法（已确认收货、已冲销这类）按存的状态认；不是这些旧叫法是 undefined */
  matchesFlowSaying: (row: { status?: string; replacedBy?: unknown }, kind: FlowKind, word: string) => boolean | undefined;
  /** 送货、完工更正卡片上原单那几行（取自方案里的预览）；别的方案（含到货更正）是 null，照普通单据列 */
  correctionCardLines: (plan: toolKit.ToolPlan) => toolKit.CardLine[] | null;
};
