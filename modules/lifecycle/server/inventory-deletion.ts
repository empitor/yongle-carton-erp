import { AppError } from '../../core/server/index.js';
import type { InventoryDeletion } from './sockets/lifecycle-registry.js';

let registered: InventoryDeletion | undefined;

/** 库存模块提供删除确认用的流水摘要和预览显示的数量。 */
export function registerInventoryDeletion(rules: InventoryDeletion) {
  if (registered) throw new AppError('库存删除预览规则已登记。', 500);
  registered = rules;
}

export function inventoryDeletion() {
  if (!registered) throw new AppError('库存删除预览规则尚未登记。', 500);
  return registered;
}
