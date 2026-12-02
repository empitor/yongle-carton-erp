import type { FlowKind } from './flow-kinds.js';

/** 单据的名字：全站一个说法（详情头部、窗口标题、流水来源、关联单据、“关联与历史”都用它） */
export const flowNames: Record<FlowKind, string> = {
  arrival: '到货单',
  task: '生产任务',
  production: '完工记录',
  delivery: '送货单',
};

/** 说到某一张单据时，用“完工单”等单据名。 */
export const flowDocNames: Record<FlowKind, string> = {
  ...flowNames,
  production: '完工单',
};
