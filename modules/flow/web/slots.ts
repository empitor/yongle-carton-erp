import { componentSlot, useSlots } from '../../core/web/index';
import type { FlowSlots } from './sockets/flow-slots';

type Slot<K extends keyof FlowSlots> = FlowSlots[K] | undefined;

/** 本模块页面里留给别家的位置（形状见 sockets/flow-slots.ts，装配 src/slots.ts 填） */
export const FlowSlot = {
  DocumentExport: componentSlot((s): Slot<'DocumentExport'> => s.DocumentExport),
  DeleteRecords: componentSlot((s): Slot<'DeleteRecords'> => s.DeleteRecords),
  RecordContext: componentSlot((s): Slot<'RecordContext'> => s.RecordContext),
  /** 能不能看财务由财务段自己判断；按需加载时不占位 */
  FinanceRelated: componentSlot((s): Slot<'FinanceRelated'> => s.FinanceRelated, null),
};

/** 订单关联单据的读法（业务总览给）：没装上是 undefined，当作订单没有在做的任务 */
export const useFlowRelated = (): Slot<'related'> => useSlots().related;
