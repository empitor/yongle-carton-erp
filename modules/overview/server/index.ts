import { overviewTools } from './assistant.js';
import { historyRefs } from './history-refs.js';
import type { OverviewForApp } from './sockets/overview-for-app.js';
import type { OverviewForAssistant } from './sockets/overview-for-assistant.js';
import { recordContext } from './record-context.js';
import { workbenchRouter } from './workbench-router.js';

/** 交给装配的（插座 sockets/overview-for-app.ts）：业务总览的地址 */
export const overviewForApp: OverviewForApp = { router: workbenchRouter };
/** 给助手用的（插座 sockets/overview-for-assistant.ts）：修改历史、经营概况两条只读工具，卡片上把引用换成名称，查删改影响 */
export const overviewForAssistant: OverviewForAssistant = { tools: overviewTools, historyRefs, recordContext };
