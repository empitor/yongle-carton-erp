import { componentSlot, useSlots } from '../../core/web/index';
import type { OperationsSlots } from './sockets/operations-slots';

type Slot<K extends keyof OperationsSlots> = OperationsSlots[K] | undefined;

/** 本模块页面里留给别家的位置（形状见 sockets/operations-slots.ts，装配 src/slots.ts 填） */
export const OperationsSlot = {
  WarehouseDocuments: componentSlot((s): Slot<'WarehouseDocuments'> => s.WarehouseDocuments),
  DeliveryPlan: componentSlot((s): Slot<'DeliveryPlan'> => s.DeliveryPlan),
  BatchReceive: componentSlot((s): Slot<'BatchReceive'> => s.BatchReceive),
  ArrivalCorrection: componentSlot((s): Slot<'ArrivalCorrection'> => s.ArrivalCorrection),
  CompletionInfoDialog: componentSlot((s): Slot<'CompletionInfoDialog'> => s.CompletionInfoDialog),
  ReceiptHistory: componentSlot((s): Slot<'ReceiptHistory'> => s.ReceiptHistory),
  DocumentExport: componentSlot((s): Slot<'DocumentExport'> => s.DocumentExport),
  RelatedBusiness: componentSlot((s): Slot<'RelatedBusiness'> => s.RelatedBusiness),
  RecordContext: componentSlot((s): Slot<'RecordContext'> => s.RecordContext),
  DeleteRecords: componentSlot((s): Slot<'DeleteRecords'> => s.DeleteRecords),
  RecordDialog: componentSlot((s): Slot<'RecordDialog'> => s.RecordDialog),
};

/** 装配填的服务接口（没装上是 undefined，由用的地方说清楚） */
export function useOperationsServices(): { related: Slot<'related'>; stockBatchFacts: Slot<'stockBatchFacts'> } {
  const { related, stockBatchFacts } = useSlots();
  return { related, stockBatchFacts };
}
