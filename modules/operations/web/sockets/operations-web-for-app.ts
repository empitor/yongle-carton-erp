import type { OperationsCatalog } from './shared-catalog';

/** 交给装配前端的：首屏的搜索面板读供应商、采购单、库存品。只有请求，不带界面件 */
export type OperationsWebForApp = {
  catalog: OperationsCatalog;
};
