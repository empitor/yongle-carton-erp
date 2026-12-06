// 两端都用的设置页签地址，经出口给。助手打开页面用的页面说明、别名和地址只有服务端用，在 ../server/page-navigation.ts。
import { pageHref } from '../../core/shared/index.js';
import '../../ai/shared/index.js';

export const assistantManagementHash = pageHref('ai-settings', { tab: 'tools' });
/**
 * 设置里能改业务的账号都能看的页签（读模板要业务编辑权限，只读和出纳看不到）。其余（API 配置、提示词、消息接入、高级）
 * 只给超级管理员账号：别的能改业务的账号设置页里只有这一个页签（src/app-shell.ts 的 settingsTabsOf），
 * 助手也不替他们打开那几个（ui.open）。
 */
export const businessSettingsTab = 'templates' as const;
