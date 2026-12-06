import { AppError, type Store } from '../../core/server/index.js';
import type { FlowOperationsHooks, OperationsRegistry } from './sockets/operations-registry.js';

export type { FlowOperationsHooks, ProductionFact, ReceiveResult } from './sockets/operations-registry.js';

let flowHooks: FlowOperationsHooks | undefined;

type BatchExportHooks = {
  link(store: Store, batchId: number, exportId: string): void;
  remove(store: Store, batchId: number): void;
};
let batchExportHooks: BatchExportHooks | undefined;

/** 单据流转登记单据事实和连带的口子（插座 sockets/operations-registry.ts） */
export const operationsRegistry: OperationsRegistry = {
  registerFlow(hooks: FlowOperationsHooks): void {
    if (flowHooks) throw new AppError('单据流转模块已登记采购库存钩子。', 500);
    flowHooks = hooks;
  },
};

export function registerBatchExports(hooks: BatchExportHooks): void {
  if (batchExportHooks) throw new AppError('单据导出模块已登记订货批次的来源导出。', 500);
  batchExportHooks = hooks;
}

export function requireBatchExportHooks(): BatchExportHooks {
  if (!batchExportHooks) throw new AppError('缺少单据导出模块的订货批次来源登记。', 500);
  return batchExportHooks;
}

export function requireFlowHooks(): FlowOperationsHooks {
  if (!flowHooks) throw new AppError('缺少单据流转模块的采购库存钩子登记。', 500);
  return flowHooks;
}
