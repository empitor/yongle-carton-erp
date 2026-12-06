import type { UiComponent } from '../../../core/web/index';

/** 装配按需加载的财务各页：page 是地址上的哪一页 */
export type FinancePagesForApp = {
  FinancePages: UiComponent<{ page: string }>;
};
