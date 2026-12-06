import type { BusinessSlotTypes, UiComponent } from '../../../core/web/index';

/** 装配按需加载的今日页，和填进插槽的关联记录窗、详情里的关联段 */
export type OverviewPagesForApp = {
  DashboardPage: UiComponent<object>;
  /** 一条记录的关联记录和修改历史：label 是编号或名称，显示在标题下面 */
  RecordContext: UiComponent<{ module: string; id: number; label?: string; close: () => void }>;
  RelatedBusiness: UiComponent<BusinessSlotTypes['RelatedBusinessProps']>;
};
