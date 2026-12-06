/**
 * 插座 flowForAssistant：单据流转交给助手的。助手拿 tools 拼工具目录，cards 写确认卡片上的单据；
 * 卡片作废的通用绑定、删除要不要密码、系统体检用另外三样。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/flow/tests/sockets/。
 */
import type { Store, toolKit } from '../../../core/server/index.js';

/** 单据流转的工具不要用工具的一方给的服务：业务库和外壳就够，服务按库现建 */
export type FlowToolContext = toolKit.ToolContext;

export type FlowForAssistant = {
  /**
   * 18 条：到货记录和采购退货（arrival.records、purchase_return.*）、三种更正（arrival/delivery/production.correct）、
   * 仓库日台账和单据办事（flow.*、delivery.mark_delivered）、成品批次（inventory.batches）、送货和生产试算（delivery.plan、production.plan）
   */
  tools: readonly toolKit.ToolDefinition<FlowToolContext>[];
  /**
   * 确认卡片上的单据：到货、生产任务、完工、送货（kind 是单据种类）和采购退货（purchase_return）。
   * 四种单据按种类认没写模块的方案，排在前面
   */
  cards: readonly toolKit.RecordCardKind<FlowToolContext>[];
  /** 全部单据的编号、版本号、单号和归档标记，按编号排（没写模块的方案的卡片绑定这些，确认时再比） */
  documentVersions: (store: Store) => { id: number; version: number; number: string; archived: number }[];
  /** 这种单据里还没核对的编号；不是单据种类的是空的。删的全是这种单据时不用输密码 */
  draftIds: (store: Store, kind: string) => number[];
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
