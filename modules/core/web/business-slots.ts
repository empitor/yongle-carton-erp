// 业务页面里留给别的模块的组件插槽，合成一个对象经 index.ts 对外；实现由 src/slots.ts 装配时填进 modules/core/web/slots.tsx
import { componentSlot } from './slots';

export const BusinessSlots = {
  WarehouseDocuments: componentSlot((s) => s.WarehouseDocuments),
  DeliveryPlan: componentSlot((s) => s.DeliveryPlan),
  TaskPlan: componentSlot((s) => s.TaskPlan),
  PurchaseLaunch: componentSlot((s) => s.PurchaseLaunch),
  BatchReceive: componentSlot((s) => s.BatchReceive),
  ArrivalCorrection: componentSlot((s) => s.ArrivalCorrection),
  CompletionInfoDialog: componentSlot((s) => s.CompletionInfoDialog),
  ReceiptHistory: componentSlot((s) => s.ReceiptHistory),
  DocumentExport: componentSlot((s) => s.DocumentExport),
  RecordContext: componentSlot((s) => s.RecordContext),
  RecordDialog: componentSlot((s) => s.RecordDialog),
  RelatedBusiness: componentSlot((s) => s.RelatedBusiness),
  DeleteRecords: componentSlot((s) => s.DeleteRecords),
  FinanceRelated: componentSlot((s) => s.FinanceRelated, null),
  DataManagementEditor: componentSlot((s) => s.DataManagementEditor, null),
};
