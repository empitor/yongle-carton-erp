import type { AuthState, BusinessSlotTypes, UiComponent } from '../../../core/web/index';

/** 订单、客户、产品页（归档页也用同一套读取和编辑窗） */
export type SalesPagesProps = {
  page: string;
  routeKey: string;
  auth: AuthState;
  financeOnly: boolean;
  canCreate: boolean;
  title: string;
  /** 归档页正看哪类档案 */
  trashEntity: BusinessSlotTypes['RecordLifecycleProps']['entity'];
  /** 归档页换了选择就加一，清掉搜索 */
  archiveChange: number;
  showTrash: boolean;
  notify: (message: string, tone?: 'done' | 'error') => void;
};

/** 装配按需加载的订单、客户、产品页 */
export type SalesPagesForApp = { SalesPages: UiComponent<SalesPagesProps> };
