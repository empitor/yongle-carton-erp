// 大页面按需加载，首屏只下载用到的部分。App 和归档页（RecordPages）共用这几个定义。
import { lazy } from 'react';
import { loadWithDeletionRules } from './deletion-rules';

export const FinancePages = lazy(() => import('../modules/finance/web/pages').then((m) => ({ default: m.financePagesForApp.FinancePages })));
export const AiSettingsHub = lazy(() => import('./AiSettingsHub'));
export const AccountManagement = lazy(() => import('../modules/accounts/web/pages').then((m) => ({ default: m.accountsPagesForApp.AccountManagement })));
export const OperationsPage = lazy(() => import('../modules/operations/web/pages').then((m) => ({ default: m.operationsPagesForApp.OperationsPage })));
export const FlowPage = lazy(() => import('../modules/flow/web/pages').then((m) => ({ default: m.flowPages.FlowPage })));
export const GlobalAssistant = lazy(() =>
  loadWithDeletionRules(() => import('../modules/assistant/web/pages').then((m) => ({ default: m.assistantPagesForApp.GlobalAssistant }))),
);
export const OrderImportPage = lazy(() => import('../modules/import/web/pages').then((m) => ({ default: m.importPagesForApp.OrderImportPage })));
export const InboxPage = lazy(() => import('../modules/inbox/web/pages').then((m) => ({ default: m.inboxPagesForApp.InboxPage })));

export const SalesPages = lazy(() => import('../modules/sales/web/pages').then((m) => ({ default: m.salesPagesForApp.SalesPages })));
export const DashboardPage = lazy(() => import('../modules/overview/web/pages').then((m) => ({ default: m.overviewPagesForApp.DashboardPage })));
export const TrashPage = lazy(() =>
  loadWithDeletionRules(() => import('../modules/lifecycle/web/pages').then((m) => ({ default: m.lifecyclePagesForApp.TrashPage }))),
);
