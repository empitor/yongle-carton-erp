import { componentSlot, useSlots } from '../../core/web/index';
import type { ImportSlots } from './sockets/import-slots';

/** 本模块页面里留给别家的位置（形状见 sockets/import-slots.ts，装配 src/slots.ts 填） */
export const ImportSlot = {
  /** 按需加载时不占位 */
  DataManagementEditor: componentSlot((s): ImportSlots['DataManagementEditor'] | undefined => s.DataManagementEditor, null),
};

const adminMissing = () => Promise.reject(new Error('本机管理入口没有装上，请刷新页面后重试。'));
/** 本机管理员操作用的接口（数据管理给）；没装上时调用会报错，不会悄悄跳过。 */
export function useAdmin(): ImportSlots['admin'] {
  const admin: ImportSlots['admin'] | undefined = useSlots().admin;
  return admin ?? { forkWorkspace: adminMissing };
}
