import type { UiComponent } from '../../../core/web/index';

/** 装配按需加载、填进插槽 FinanceRelated 的：订单、送货单、到货单详情里的财务段（不带整套财务页面） */
export type FinanceRelatedPagesForApp = {
  FinanceRelated: UiComponent<{ kind: 'orders' | 'delivery' | 'arrival'; id: number }>;
};
