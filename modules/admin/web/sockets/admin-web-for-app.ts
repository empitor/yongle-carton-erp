import type { AuthState, UiComponent } from '../../../core/web/index';
import type { WorkspaceResponse } from '../../shared/index.js';

/** 装配用的：账号菜单的“系统维护”窗、页面顶上的超级管理员模式横幅，和插槽 admin（本机管理员的数据管理接口） */
export type AdminWebForApp = {
  superModeViews: {
    /** “系统维护”窗：进、出超级管理员模式（changeMode 由装配给，用账号的请求） */
    Panel: UiComponent<{
      session: AuthState;
      busy: boolean;
      setBusy: (busy: boolean) => void;
      changeMode: (enter: boolean, password: string) => Promise<unknown>;
      close: () => void;
    }>;
    /** 超级管理员模式的横幅：until 是模式到期的时间 */
    Banner: UiComponent<{ until: unknown }>;
  };
  admin: {
    /** 复制一份 AI 识别文件（本机管理员用来改识别结果、重新识别）：结果里每份办成了带新文件的编号，没办成带原因 */
    forkWorkspace(id: string): Promise<WorkspaceResponse>;
  };
};
