import type { UiComponent } from '../../../core/web/index';

/** 装配按需加载的采购库存页和填进插槽 PurchaseLaunch 的发起采购窗 */
export type OperationsPagesForApp = {
  /** 供应商、采购单、仓储页；recycle 是归档页里看已归档的 */
  OperationsPage: UiComponent<{ mode: 'suppliers' | 'purchases' | 'warehouse'; recycle?: boolean }>;
  /** 按订单发起采购：一张订单时可以只采其中几个产品 */
  PurchaseLaunch: UiComponent<{ orderIds: number[]; productIds?: number[]; close: () => void; done?: (message: string) => void }>;
};
