import type { FlowKind } from '../../shared/index.js';
import type { deliverySites } from '../../shared/delivery-plan.js';
import type { flowFieldReferences } from '../../shared/field-references.js';
import type { CorrectableKind } from './shared-documents';

/**
 * 交给数据管理前端的（数据管理页面改单据）：能不能更正、更正按钮和说明存完的一句；送货单换客户时厂区和联系方式怎么跟着变、
 * 单据存的状态和叫法、待核对按单据的叫法、存的状态按单据种类一个词说清、单据字段引用哪张表。只有文字和规则，不带窗口（窗口在 flowParts）
 */
export type FlowWebForAdmin = {
  /** 是不是能更正、能改说明的单据种类 */
  isCorrectable(kind: unknown): kind is CorrectableKind;
  /** “更正××单” */
  correctLabel(kind: CorrectableKind): string;
  /** 说明保存完给人看的一句 */
  infoSavedMessage(kind: CorrectableKind, result: { number: string; changed: boolean }): string;
  deliverySites: typeof deliverySites;
  flowStates: Readonly<Record<string, string>>;
  pendingLabels: Readonly<Partial<Record<FlowKind, string>>>;
  storedFlowStatusName: (kind: FlowKind, status: string) => string;
  references: typeof flowFieldReferences;
};
