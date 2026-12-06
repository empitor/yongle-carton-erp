/**
 * 插座 accountsForApp：账号交给装配的（服务端；页面那边的叫 accountsWebForApp，在 web/sockets/）。装配和维护命令行打开账号库建登录管理，
 * 挂 /api/auth、请求关卡和各模块地址认人都用它；助手查登录记录经这里读。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/accounts/tests/sockets/。
 *
 * Auth 是账号自己的登录管理（router() 交 /api/auth 的地址，另有请求身份 RequestAuth 那几样、账号清单）：
 * 插座文件不引本模块的实现，类型写成类型参数，由实现标注时填上；装配原样传给要它的模块。
 */
import type { Actor, Deployment } from '../../../core/server/index.js';

/** 登录记录的筛选：时间段、账号名（做事的人）、事件叫法（含这几个字就算）；分页（默认 20，最多 50） */
export type LoginRecordFilter = { from?: string; to?: string; account?: string; event?: string; limit?: number; offset?: number };
/** 一页登录记录，新的在前：时间、做事的账号名（账号删了是“—”）、事件叫法、被处理的账号 */
export type LoginRecordPage = {
  total: number;
  more: boolean;
  items: { time: string; account: string; event: string; target?: string }[];
};

export type AccountsForApp<Auth> = {
  /** 账号库的默认位置：业务库目录下 security/users.sqlite */
  defaultPath: () => string;
  /**
   * 打开账号库建登录管理：localAdministration 是正式服务（本机管理员能在本机做的那几样），
   * deployment 是服务器部署方式（不给是本机运行）；维护命令行只给库的位置
   */
  open: (file: string, options?: { localAdministration?: boolean; deployment?: Deployment }) => Auth;
  /** 读登录记录：只给超级管理员，不含口令、哈希、会话 */
  loginRecords: (auth: Auth, who: Actor | null | undefined, filter?: LoginRecordFilter) => LoginRecordPage;
};
