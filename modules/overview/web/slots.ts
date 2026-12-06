import { componentSlot } from '../../core/web/index';
import type { OverviewSlots } from './sockets/overview-slots';

type Slot<K extends keyof OverviewSlots> = OverviewSlots[K] | undefined;

/** 本模块页面里留给别家的位置（形状见 sockets/overview-slots.ts，装配 src/slots.ts 填） */
export const OverviewSlot = {
  RecordDialog: componentSlot((s): Slot<'RecordDialog'> => s.RecordDialog),
  DocumentExport: componentSlot((s): Slot<'DocumentExport'> => s.DocumentExport),
  /** 按需加载时不占位 */
  FinanceRelated: componentSlot((s): Slot<'FinanceRelated'> => s.FinanceRelated, null),
};
