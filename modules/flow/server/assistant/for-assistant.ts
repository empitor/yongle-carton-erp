// 只管：单据流转交给助手的东西拼成一份（server/index.ts 标注成插座 flowForAssistant）：18 条工具、
// 确认卡片上的单据、全部单据的版本号、还没核对的单据（删除要不要密码）、库存一致性核对（系统体检）。
import type { Store } from '../../../core/server/index.js';
import { isFlowKind } from '../../shared/index.js';
import { documentVersions } from '../documents/document-lookups.js';
import { draftIds } from '../documents/read.js';
import { inventoryConsistency } from '../rules/inventory-check.js';
import { arrivalTools } from './arrivals.js';
import { flowCards } from './cards.js';
import { correctionTools } from './corrections.js';
import { flowDocTools } from './flow-docs.js';
import { planningTools } from './planning.js';

export const forAssistant = {
  tools: [...flowDocTools, ...planningTools, ...arrivalTools, ...correctionTools],
  cards: flowCards,
  documentVersions: (store: Store) => documentVersions(store),
  draftIds: (store: Store, kind: string) => (isFlowKind(kind) ? draftIds(store, kind) : []),
  inventoryConsistency,
};
