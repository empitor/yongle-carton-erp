import type { UiComponent } from '../../../core/web/index';

/** 装配按需加载、填进插槽的数据管理编辑窗（本机管理员用） */
export type AdminPagesForApp = {
  /** initialModule 是打开时先看哪一类（默认订单） */
  DataManagementEditor: UiComponent<{ close: () => void; initialModule?: string }>;
};
