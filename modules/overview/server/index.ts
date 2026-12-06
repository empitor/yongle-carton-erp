import { overviewTools } from './assistant.js';
import { historyRefs } from './history-refs.js';
import type { OverviewForAssistant } from './sockets/overview-for-assistant.js';

export { recordContext } from './record-context.js';
export { workbenchRouter } from './workbench-router.js';
/** 给助手用的（插座 sockets/overview-for-assistant.ts）：修改历史、经营概况两条只读工具，卡片上把引用换成名称 */
export const overviewForAssistant: OverviewForAssistant = { tools: overviewTools, historyRefs };
