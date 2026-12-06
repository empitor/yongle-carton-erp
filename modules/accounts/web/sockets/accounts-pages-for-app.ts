import type { UiComponent } from '../../../core/web/index';

/** 装配按需加载的账号管理页 */
export type AccountsPagesForApp = {
  /** 账号管理：selfId 是自己的账号，isAdmin 是能管账号的管理员，pending 是待处理的申请数 */
  AccountManagement: UiComponent<{ selfId: string; isAdmin: boolean; pending: number }>;
};
