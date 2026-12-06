import { registries, type Store } from '../../core/server/index.js';
import { isRecord } from '../../core/shared/index.js';
import { operationsFieldReferences } from '../../operations/shared/index.js';
import type { HistoryRefs } from '../shared/index.js';
import { refTables } from '../shared/history-fields.js';

type HistoryRefTable = keyof HistoryRefs;
/** 审计内容往下找引用编号最多找几层（内容是服务端自己写的，几层就到底；防止异常数据绕圈） */
const MAX_REF_DEPTH = 8;

/** 审计内容里引用到的编号，按表收齐，给服务端一次查名称（不逐条查） */
export function historyRefIds(details: unknown[], self?: { module: string; id: number }) {
  const found = new Map<HistoryRefTable, Set<number>>();
  const add = (table: HistoryRefTable, v: unknown) => {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v <= 0) return;
    const ids = found.get(table) ?? new Set<number>();
    ids.add(v);
    found.set(table, ids);
  };
  const walk = (v: unknown, depth: number) => {
    if (depth > MAX_REF_DEPTH) return;
    if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
    else if (isRecord(v))
      for (const [k, x] of Object.entries(v)) {
        const table = refTables[k];
        if (table) Array.isArray(x) ? x.forEach((n) => add(table, n)) : add(table, x);
        else walk(x, depth + 1);
      }
  };
  for (const d of details) walk(d, 0);
  const stock = operationsFieldReferences.stockId.history;
  if (self?.module === stock) add(stock, self.id);
  return found;
}

/**
 * 修改历史里引用到的客户、产品、订单、单据……换成名称或单号：按表一次查齐（不逐条查），归档的也算。
 * 查不到的（永久删除了）不给，显示时先用审计里的名称快照，再写“已删除的记录”。
 * self：这条记录自己（库存品的出入库要用它的单位）。
 */
export function historyRefs(store: Store, details: unknown[], self?: { module: string; id: number }): HistoryRefs {
  return Object.fromEntries(
    [...historyRefIds(details, self)]
      .map(([table, refs]) => [table, Object.fromEntries(registries.auditHistory.read(store, table, [...refs]))]),
  );
}
