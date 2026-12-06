import { componentSlot, useSlots } from '../../core/web/index';
import type { SalesSlots } from './sockets/sales-slots';

type Slot<K extends keyof SalesSlots> = SalesSlots[K] | undefined;

/** 本模块页面里留给别家的位置（形状见 sockets/sales-slots.ts，装配 src/slots.ts 填） */
export const SalesSlot = {
  TaskPlan: componentSlot((s): Slot<'TaskPlan'> => s.TaskPlan),
  DeliveryPlan: componentSlot((s): Slot<'DeliveryPlan'> => s.DeliveryPlan),
  PurchaseLaunch: componentSlot((s): Slot<'PurchaseLaunch'> => s.PurchaseLaunch),
  RelatedBusiness: componentSlot((s): Slot<'RelatedBusiness'> => s.RelatedBusiness),
  RecordContext: componentSlot((s): Slot<'RecordContext'> => s.RecordContext),
  DeleteRecords: componentSlot((s): Slot<'DeleteRecords'> => s.DeleteRecords),
  RecordDialog: componentSlot((s): Slot<'RecordDialog'> => s.RecordDialog),
};

/** 关联单据的读法（业务总览给）：没装上是 undefined，当作没有关联单据 */
export const useSalesRelated = (): Slot<'related'> => useSlots().related;
