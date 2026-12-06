// 账号模块的对外入口。
import './operation-labels.js';
import { defaultAccountPath } from '../schema/config.js';
import { AuthManager } from './auth.js';
import { readLoginRecords } from './login-records.js';
import type { AccountsForApp } from './sockets/accounts-for-app.js';

export { AuthManager } from './auth.js';
export { readLoginRecords } from './login-records.js';
/** 交给装配的（插座 sockets/accounts-for-app.ts）：打开账号库建登录管理、读登录记录 */
export const accountsForApp: AccountsForApp<AuthManager> = {
  defaultPath: defaultAccountPath,
  open: (file, options) => new AuthManager(file, Date.now, options),
  loginRecords: (auth, who, filter) => readLoginRecords(auth.db, who, filter),
};
