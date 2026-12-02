// 业务页面里留给别的模块的组件插槽，合成一个对象经 index.ts 对外；实现由 src/slots.ts 装配时填进 modules/core/web/slots.tsx
import { FinanceRelatedSlot } from './FinanceRelatedSlot';
import {
  BatchReceiveSlot,
  CompletionInfoDialogSlot,
  DataManagementEditorSlot,
  DeleteRecordsSlot,
  DeliveryPlanSlot,
  DocumentExportSlot,
  PurchaseLaunchSlot,
  ReceiptHistorySlot,
  RecordContextSlot,
  RecordDialogSlot,
  RelatedBusinessSlot,
  TaskPlanSlot,
  WarehouseDocumentsSlot,
} from './slots';

export const BusinessSlots = {
  WarehouseDocuments: WarehouseDocumentsSlot,
  DeliveryPlan: DeliveryPlanSlot,
  TaskPlan: TaskPlanSlot,
  PurchaseLaunch: PurchaseLaunchSlot,
  BatchReceive: BatchReceiveSlot,
  CompletionInfoDialog: CompletionInfoDialogSlot,
  ReceiptHistory: ReceiptHistorySlot,
  DocumentExport: DocumentExportSlot,
  RecordContext: RecordContextSlot,
  RecordDialog: RecordDialogSlot,
  RelatedBusiness: RelatedBusinessSlot,
  DeleteRecords: DeleteRecordsSlot,
  FinanceRelated: FinanceRelatedSlot,
  DataManagementEditor: DataManagementEditorSlot,
};
