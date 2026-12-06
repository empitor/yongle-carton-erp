import { componentSlot } from '../../core/web/index';
import type { AdminSlots } from './sockets/admin-slots';

/** 本模块页面里留给别家的位置（形状见 sockets/admin-slots.ts，装配 src/slots.ts 填） */
export const AdminSlot = {
  DeleteRecords: componentSlot((s): AdminSlots['DeleteRecords'] | undefined => s.DeleteRecords),
};
