import type { AccountApi } from '../../shared/index';
import type { SessionState } from '../../shared/session-state.js';

/** 登录页的几个请求的正文 */
type LoginBody<P extends 'setup' | 'login' | 'apply' | 'forgot'> = AccountApi[`POST /auth/${P}`]['body'];

/**
 * 登录页、账号菜单和启动装配用的账号请求。还没登录的几个带登录页拿到的页面凭证 csrf；
 * 没办成的抛错，原因给人看
 */
export type AccountsWebForApp = {
  /** 建第一个管理员 */
  setup(csrf: string, body: LoginBody<'setup'>): Promise<void>;
  login(csrf: string, body: LoginBody<'login'>): Promise<void>;
  /** 申请账号 */
  apply(csrf: string, body: LoginBody<'apply'>): Promise<void>;
  /** 忘记密码 */
  forgot(csrf: string, body: LoginBody<'forgot'>): Promise<void>;
  /** 改自己的密码（右上角“修改密码”和临时密码登录后的强制改密） */
  changePassword(current: string, password: string): Promise<AccountApi['POST /auth/password']['response']>;
  /** 退出当前账号，回到首页重新加载 */
  signOut(): Promise<void>;
  /** 进、出超级管理员模式（进要本人密码） */
  changeSuperMode(
    enter: boolean,
    password: string,
  ): Promise<AccountApi['POST /auth/super-admin/:action']['response']>;
  /** 当前会话：读（页面轮询时 quiet 静默）、按会话的样子解析（对不上是 null） */
  session: {
    read(options?: { signal?: AbortSignal; quiet?: boolean }): Promise<Response>;
    parse(body: unknown): SessionState | null;
  };
};
