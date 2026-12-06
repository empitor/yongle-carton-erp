/**
 * 插座 flowForAssistant：单据流转交给助手的。助手拿 tools 拼工具目录，更正卡片的几行、删除要不要密码、系统体检用另外三样。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/flow/tests/sockets/。
 */
import type { Store, toolKit } from '../../../core/server/index.js';
import type { FlowKind } from '../../shared/index.js';

/** 单据流转的工具不要用工具的一方给的服务：业务库和外壳就够，服务按库现建 */
export type FlowToolContext = toolKit.ToolContext;

export type FlowForAssistant = {
  /**
   * 18 条：到货记录和采购退货（arrival.records、purchase_return.*）、三种更正（arrival/delivery/production.correct）、
   * 仓库日台账和单据办事（flow.*、delivery.mark_delivered）、成品批次（inventory.batches）、送货和生产试算（delivery.plan、production.plan）
   */
  tools: readonly toolKit.ToolDefinition<FlowToolContext>[];
  /** 送货、完工更正卡片上原单那几行（取自方案里的预览）；别的方案（含到货更正）是 null，照普通单据列 */
  correctionCardLines: (plan: toolKit.ToolPlan) => toolKit.CardLine[] | null;
  /** 还没核对的单据编号（不给种类是全部种类）：删的全是这种单据时不用输密码 */
  draftIds: (store: Store, kind?: FlowKind) => number[];
  /**
   * 库存全库一致性核对（体检用）：七项各给全部说法，unfinished 是没核对完的（哪份内容读不出来），
   * unreadableDocuments 是内容读不出来的单据、采购退货
   */
  inventoryConsistency: (store: Store) => {
    reversedNotZero: string[];
    pendingWithMovements: string[];
    effectiveWithReversals: string[];
    orphanMovements: string[];
    ledgerMismatches: string[];
    receivedMismatches: string[];
    taskProgressMismatches: string[];
    unfinished: string[];
    unreadableDocuments: string[];
  };
};
