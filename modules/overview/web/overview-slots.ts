// 按需加载的今日页，和业务总览给别的模块页面填的组件插槽（装配从 pages.ts 按需加载后填进 modules/core/web/slots.tsx）：
// 关联记录窗、详情里的关联段
import DashboardPage from './DashboardPage';
import RecordContext from './RecordContext';
import RelatedBusiness from './RelatedBusiness';
import type { OverviewPagesForApp } from './sockets/overview-pages-for-app';

export const overviewPagesForApp: OverviewPagesForApp = { DashboardPage, RecordContext, RelatedBusiness };
