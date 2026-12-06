// 数据管理给装配的：账号菜单的“系统维护”窗和超级管理员模式横幅，和插槽 admin（接口定义在 modules/core/web/slots.tsx）
import { forkWorkspaces } from './data-api';
import { MaintenancePanel, SuperModeBanner } from './MaintenancePanel';
import type { AdminWebForApp } from './sockets/admin-web-for-app';

export const adminWebForApp: AdminWebForApp = {
  superModeViews: { Panel: MaintenancePanel, Banner: SuperModeBanner },
  /** 本机管理员复制 AI 识别文件 */
  admin: { forkWorkspace: (id) => forkWorkspaces([{ id }]) },
};
