// 只管：单据流转交给助手的东西拼成一份（server/index.ts 标注成插座 flowForAssistant）：18 条工具、
// 按状态筛单据的两个比法（records.* 用，和列表的状态筛选同一份）、更正卡片的几行。
import { matchesFlowSaying, matchesFlowStatus } from '../../shared/physical-flow.js';
import { arrivalTools } from './arrivals.js';
import { correctionCardLines, correctionTools } from './corrections.js';
import { flowDocTools } from './flow-docs.js';
import { planningTools } from './planning.js';

export const forAssistant = {
  tools: [...flowDocTools, ...planningTools, ...arrivalTools, ...correctionTools],
  matchesFlowStatus,
  matchesFlowSaying,
  correctionCardLines,
};
