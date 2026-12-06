import type { UiComponent } from '../../../core/web/index';
import type { PurchaseStatusTone } from './shared-catalog';

/** 交给业务总览前端的：采购单状态的颜色，今日页的“登记到货”“导出订货单”两个按钮 */
export type OperationsWebForOverview = {
  statusTone: PurchaseStatusTone;
  /** “登记到货”按钮：按采购单或订货单开登记到货窗 */
  BatchReceiveButton: UiComponent<{ purchaseId?: number; batchId?: number; primary?: boolean; label?: string }>;
  /** “导出订货单”按钮：按几张采购单开导出窗 */
  OrderBatchButton: UiComponent<{ purchaseIds: number[]; primary?: boolean; label?: string }>;
};
