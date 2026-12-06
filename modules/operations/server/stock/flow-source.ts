import { flowEntityPrefix } from '../../shared/index.js';

/** 流水来源是否挂着流转单据，含历史的 flow_ 来源编码（前缀 flowEntityPrefix 在 modules/operations/shared/movement-filters.ts）。 */
export const isFlowMovementSource = (source: string): boolean => source.startsWith(flowEntityPrefix);
