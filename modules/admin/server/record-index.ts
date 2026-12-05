import type { Store } from '../../core/server/index.js';
import { isFlowKind, type FlowKind, type recordKinds } from '../../flow/shared/index.js';
import { flowReads } from '../../flow/server/index.js';
import { operationsForAssistant } from '../../operations/server/index.js';
import type { RecordEntity } from '../../operations/shared/index.js';

/*
 * 数据管理挑一页、按关键字搜用的目录：一个模块全部记录的编号和单号或名称，只读两三列、不组装视图。
 * 档案（客户、产品、供应商、库存品）按名称，订单、采购单和四种单据按单号；读法是各业务模块现成的轻量只读出口。
 */

type IndexModule = (typeof recordKinds)[number];
/** 目录里的一条：编号和单号或名称（搜索就搜它） */
type IndexEntry = { id: number; label: string };

const named = (found: readonly { id: number; name: string }[]) => found.map((r) => ({ id: r.id, label: r.name }));
const numbered = (found: readonly { id: number; number: string }[]) => found.map((r) => ({ id: r.id, label: r.number }));
/** 档案、订单、采购单、库存品各按什么读 */
const entityIndex: { [E in RecordEntity]: (store: Store) => IndexEntry[] } = {
  customers: (store) => named(operationsForAssistant.namedVersions(store, 'customers')),
  products: (store) => named(operationsForAssistant.namedVersions(store, 'products')),
  suppliers: (store) => named(operationsForAssistant.namedVersions(store, 'suppliers')),
  stock_items: (store) => named(operationsForAssistant.stockVersions(store)),
  orders: (store) => numbered(operationsForAssistant.numberedVersions(store, 'orders')),
  purchases: (store) => numbered(operationsForAssistant.numberedVersions(store, 'purchases')),
};
const documentIndex = (store: Store, kind: FlowKind) => numbered(flowReads.documentVersions(store, kind));

/** 一个模块的目录，按编号从新到旧（数据管理列表、关联候选同一个先后） */
export function recordIndex(store: Store, module: IndexModule): IndexEntry[] {
  return (isFlowKind(module) ? documentIndex(store, module) : entityIndex[module](store)).sort((a, b) => b.id - a.id);
}
/** 按关键字筛目录：单号或名称里有它的（不分大小写）；空的关键字全留 */
export const labelHas = (q: string) => {
  const text = q.toLowerCase();
  return (r: IndexEntry) => r.label.toLowerCase().includes(text);
};
