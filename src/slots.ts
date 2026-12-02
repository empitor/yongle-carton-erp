// 装配：把各模块提供的组件和服务填进 modules/core/web/slots.tsx 定义好的插槽，main.tsx 启动时调 assembleSlots，渲染 App 时用。
import { lazy } from 'react';
import { PASSWORD_MAX_LENGTH } from '../modules/accounts/shared/index';
import { registerAccountSessionReader, type Slots } from '../modules/core/web/index';
import { accountActions } from '../modules/accounts/web/index';
import { financeService } from '../modules/finance/web/index';
import { importServices } from '../modules/import/web/index';
import { inboxService } from '../modules/inbox/web/index';
import { lifecycleApi } from '../modules/lifecycle/web/index';
import { overviewRelated } from '../modules/overview/web/index';
import { stockBatchFacts } from '../modules/flow/web/index';
import { RecordDialogView } from './RecordDialogs';
import { adminService } from '../modules/admin/web/index';
import { inAndroidApp, startAppBridge } from './app-bridge';
import { APP_SAVE_TIMEOUT_MS, createAppSaver } from './app-save';
import { loadWithDeletionRules } from './deletion-rules';

// 订单、送货、到货详情里的财务段：只有有财务权限的账号用得上（插槽先看权限），按需加载自己的小入口，不带整套财务页面
const FinanceRelated = lazy(() => import('../modules/finance/web/related-pages').then((m) => ({ default: m.FinanceRelated })));
// 数据管理编辑窗：只有本机管理员用，按需加载
const DataManagementEditor = lazy(() => import('../modules/admin/web/pages').then((m) => ({ default: m.DataManagementEditor })));
// 收件箱页的转订单窗（识别导入）：点了“转订单”才下载
const InboxOrderDialog = lazy(() => import('../modules/import/web/pages').then((m) => ({ default: m.InboxOrderDialog })));

const DatabaseDeleteDialog = lazy(() =>
  loadWithDeletionRules(() => import('../modules/lifecycle/web/pages').then((m) => ({ default: m.DatabaseDeleteDialog }))),
);
const WarehouseDocuments = lazy(() => import('../modules/flow/web/pages').then((m) => ({ default: m.FlowSlots.WarehouseDocuments })));
const DeliveryPlan = lazy(() => import('../modules/flow/web/pages').then((m) => ({ default: m.FlowSlots.DeliveryPlan })));
const TaskPlan = lazy(() => import('../modules/flow/web/pages').then((m) => ({ default: m.FlowSlots.TaskPlan })));
const BatchReceive = lazy(() => import('../modules/flow/web/pages').then((m) => ({ default: m.FlowSlots.BatchReceive })));
const ArrivalCorrection = lazy(() => import('../modules/flow/web/pages').then((m) => ({ default: m.FlowSlots.ArrivalCorrection })));
const CompletionInfoDialog = lazy(() => import('../modules/flow/web/pages').then((m) => ({ default: m.FlowSlots.CompletionInfoDialog })));
const ReceiptHistory = lazy(() => import('../modules/flow/web/pages').then((m) => ({ default: m.FlowSlots.ReceiptHistory })));
const PurchaseLaunch = lazy(() => import('../modules/operations/web/pages').then((m) => ({ default: m.PurchaseLaunch })));
const RecordContext = lazy(() => import('../modules/overview/web/pages').then((m) => ({ default: m.OverviewSlots.RecordContext })));
const RelatedBusiness = lazy(() => import('../modules/overview/web/pages').then((m) => ({ default: m.OverviewSlots.RelatedBusiness })));
const DocumentExport = lazy(() => import('../modules/documents/web/pages').then((m) => ({ default: m.DocumentExport })));

const slots: Slots = {
  DeleteRecords: DatabaseDeleteDialog,
  WarehouseDocuments,
  DeliveryPlan,
  TaskPlan,
  BatchReceive,
  ArrivalCorrection,
  CompletionInfoDialog,
  ReceiptHistory,
  PurchaseLaunch,
  RecordContext,
  RelatedBusiness,
  DocumentExport,
  related: overviewRelated,
  recordLifecycle: lifecycleApi.recordLifecycle,
  stockBatchFacts,
  RecordDialog: RecordDialogView,
  FinanceRelated,
  DataManagementEditor,
  InboxOrderDialog,
  aiFiles: importServices.aiFiles,
  inbox: inboxService,
  finance: financeService,
  admin: adminService,
  workspaceFiles: importServices.workspaceFiles,
  passwordMaxLength: PASSWORD_MAX_LENGTH,
};

/**
 * 页面启动时调一次：接上安卓 App 的通道（返回键、分享文件、保存文件；浏览器里没人来接通，什么都不做），交出插槽。
 * App 里保存内存里的文件交给 App（插槽 saveFile，和通道用同一个保存那一头），没接通时保存会报错，不会假装存好；
 * 浏览器和 Windows 外壳不填，交给浏览器下载。
 */
export function assembleSlots(): Slots {
  registerAccountSessionReader(accountActions.readSession);
  const appSaver = createAppSaver(APP_SAVE_TIMEOUT_MS);
  startAppBridge(window, appSaver);
  return inAndroidApp(navigator.userAgent) ? { ...slots, saveFile: appSaver.save } : slots;
}
