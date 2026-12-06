import { forAssistant } from './assistant/for-assistant.js';
import type { AdminOwn } from './assistant/context.js';
import type { AdminForAssistant } from './sockets/admin-for-assistant.js';

export { dataManagementRouter } from './data-management-router.js';
/** 交给助手的（插座 sockets/admin-for-assistant.ts）：查记录、改记录、本机数据管理的命令，记录模块对照（含页面报的记录换成模块）、收件要用的 */
export const adminForAssistant: AdminForAssistant<AdminOwn> = forAssistant;
