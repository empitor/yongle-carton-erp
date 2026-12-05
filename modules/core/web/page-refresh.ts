import { refreshOnReturn } from './return-refresh';
import { reloadAfterUpgrade, useUnsavedContent } from './server-upgrade';
import { UpgradeNotice } from './UpgradeNotice';

/**
 * 页面跟上服务器的几样：切回页面时重新取数据（return-refresh.ts）；服务器升级后自己刷新（server-upgrade.ts）
 * 和还没刷新时页面上的常驻提示（UpgradeNotice.tsx），这三样只给装配用、各装一次；
 * 不在弹层里的没存内容（如助手输入框里没发的话）用 useUnsavedContent 登记，登记着就不自动刷新。
 */
export const pageRefresh = { refreshOnReturn, reloadAfterUpgrade, UpgradeNotice, useUnsavedContent };
