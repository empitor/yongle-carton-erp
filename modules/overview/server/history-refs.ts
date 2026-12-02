import { registries, type Store } from '../../core/server/index.js';
import { historyRefIds, type HistoryRefs } from '../shared/index.js';

/**
 * 修改历史里引用到的客户、产品、订单、单据……换成名称或单号：按表一次查齐（不逐条查），归档的也算。
 * 查不到的（永久删除了）不给，显示时先用审计里的名称快照，再写“已删除的记录”。
 * self：这条记录自己（库存品的出入库要用它的单位）。
 */
export function historyRefs(store: Store, details: unknown[], self?: { module: string; id: number }): HistoryRefs {
  const ids = historyRefIds(details);
  if (self?.module === 'stock_items' && !ids.stock_items.includes(self.id)) ids.stock_items.push(self.id);
  return Object.fromEntries(
    Object.entries(ids)
      .filter(([, refs]) => refs.length)
      .map(([table, refs]) => [table, Object.fromEntries(registries.auditHistory.read(store, table, refs))]),
  );
}
