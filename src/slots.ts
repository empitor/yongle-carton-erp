// 登录后的外壳把业务模块的组件与服务接入基础插槽（登录前就要的在 src/app-start.ts）。
import { lazy, type ComponentProps, type ComponentType } from 'react';
import type { FileSaver, Slots } from '../modules/core/web/index';
import { accountActions } from '../modules/accounts/web/index';
import { financeService } from '../modules/finance/web/index';
import { importServices } from '../modules/import/web/index';
import { inboxService } from '../modules/inbox/web/index';
import { lifecycleApi } from '../modules/lifecycle/web/index';
import { overviewRelated } from '../modules/overview/web/index';
import { stockBatchFacts } from '../modules/flow/web/index';
import type { RecordEntity } from '../modules/operations/shared/index';
import type { salesFields, TrackedOrder } from '../modules/sales/shared/index';
import { RecordDialogView, type RecordDialog } from './RecordDialogs';
import { adminService } from '../modules/admin/web/index';
import { loadWithDeletionRules } from './deletion-rules';
import { FinanceRelatedSlot } from './FinanceRelatedSlot';

type Planner = Awaited<ReturnType<typeof overviewRelated.loadOrderPlanner>>;
type RelatedViews = {
  [K in Parameters<typeof overviewRelated.read>[0]]: Awaited<ReturnType<typeof overviewRelated.read<K>>>;
};

declare module '../modules/core/web/record-slot-data' {
  interface RecordSlotData {
    entity: RecordEntity;
    dialog: RecordDialog;
    primaryRelated: typeof salesFields.references.orderId.table;
    related: RelatedViews;
    plan: ReturnType<Planner>;
    hint: Pick<TrackedOrder, 'id' | 'status' | 'lines'> & { archived?: boolean };
    receiptHistoryProps: ComponentProps<typeof ReceiptHistory>;
    exportProps: ComponentProps<typeof DocumentExport>;
    session: NonNullable<ReturnType<typeof accountActions.session.parse>>;
    providers: AppSlots;
    batch: { StockBatch: Awaited<ReturnType<typeof stockBatchFacts.read>>['open'][number] };
  }
}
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

/** 每个插槽以提供方的公开组件或服务确定类型。 */
type SlotComponent<C> = C extends ComponentType<infer Props> ? ComponentType<Props> : never;
interface AppSlots {
  WarehouseDocuments: SlotComponent<typeof WarehouseDocuments>;
  DeliveryPlan: SlotComponent<typeof DeliveryPlan>;
  TaskPlan: SlotComponent<typeof TaskPlan>;
  PurchaseLaunch: SlotComponent<typeof PurchaseLaunch>;
  BatchReceive: SlotComponent<typeof BatchReceive>;
  ArrivalCorrection: SlotComponent<typeof ArrivalCorrection>;
  CompletionInfoDialog: SlotComponent<typeof CompletionInfoDialog>;
  ReceiptHistory: SlotComponent<typeof ReceiptHistory>;
  DocumentExport: SlotComponent<typeof DocumentExport>;
  RecordContext: SlotComponent<typeof RecordContext>;
  RecordDialog: SlotComponent<typeof RecordDialogView>;
  RelatedBusiness: SlotComponent<typeof RelatedBusiness>;
  DeleteRecords: SlotComponent<typeof DatabaseDeleteDialog>;
  stockBatchFacts: typeof stockBatchFacts;
  related: typeof overviewRelated;
  recordLifecycle: typeof lifecycleApi.recordLifecycle;
  FinanceRelated: SlotComponent<typeof FinanceRelatedSlot>;
  DataManagementEditor: SlotComponent<typeof DataManagementEditor>;
  InboxOrderDialog: SlotComponent<typeof InboxOrderDialog>;
  aiFiles: typeof importServices.aiFiles;
  inbox: typeof inboxService;
  finance: typeof financeService;
  admin: typeof adminService;
  saveFile: FileSaver;
  workspaceFiles: typeof importServices.workspaceFiles;
  passwordMaxLength: number;
}

/**
 * 入口（src/app-start.ts）给的插槽，登录页就要用，外壳这里不填：密码框的长度上限；
 * 安卓 App 里的保存文件（和通道用同一个保存那一头）
 */
export type EntrySlots = 'saveFile' | 'passwordMaxLength';

const slots: Required<Omit<Slots, EntrySlots>> = {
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
  FinanceRelated: FinanceRelatedSlot,
  DataManagementEditor,
  InboxOrderDialog,
  aiFiles: importServices.aiFiles,
  inbox: inboxService,
  finance: financeService,
  admin: adminService,
  workspaceFiles: importServices.workspaceFiles,
};

/** 登录后的外壳（src/Shell.tsx）在入口给的插槽（EntrySlots）上补齐其余插槽 */
export const withShellSlots = (loginSlots: Slots): Slots => ({ ...loginSlots, ...slots });
