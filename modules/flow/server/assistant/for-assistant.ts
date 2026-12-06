// 只管：单据流转交给助手的东西拼成一份（server/index.ts 标注成插座 flowForAssistant）：18 条工具、
// 更正卡片的几行、还没核对的单据（删除要不要密码）、库存一致性核对（系统体检）。
import { draftIds } from '../documents/read.js';
import { inventoryConsistency } from '../rules/inventory-check.js';
import { arrivalTools } from './arrivals.js';
import { correctionCardLines, correctionTools } from './corrections.js';
import { flowDocTools } from './flow-docs.js';
import { planningTools } from './planning.js';

export const forAssistant = {
  tools: [...flowDocTools, ...planningTools, ...arrivalTools, ...correctionTools],
  correctionCardLines,
  draftIds,
  inventoryConsistency,
};
