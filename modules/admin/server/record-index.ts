import type { Store } from '../../core/server/index.js';
import { isFlowKind, type FlowKind, type recordKinds } from '../../flow/shared/index.js';
import { flowReads } from '../../flow/server/index.js';
import { operationsForAssistant, operationsReads } from '../../operations/server/index.js';
import type { RecordEntity } from '../../operations/shared/index.js';
import { salesReads } from '../../sales/server/index.js';

/*
 * 数据管理挑一页、按关键字搜用的目录：一个模块全部记录的编号和单号或名称，只读两三列、不组装视图。
 * 档案（客户、产品、供应商、库存品）按名称，订单、采购单和四种单据按单号；读法是各业务模块现成的轻量只读出口。
 * 搜索另按记录上的客户、供应商找（byParty），和改成分页前列表在页面上搜的同几项：名称、单号、客户名、供应商名、内部编号。
 */

type IndexModule = (typeof recordKinds)[number];
/** 目录里的一条：编号和单号或名称 */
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

/** 名称里有关键字的客户、供应商（含归档的） */
type Parties = { customers: Set<number>; suppliers: Set<number> };
/** 归属（产品、订单的客户）在 parties 里的那几条 */
const ownedBy = (owners: Map<number, number | null>, parties: Set<number>) =>
  [...owners].flatMap(([id, owner]) => (owner !== null && parties.has(owner) ? [id] : []));
/**
 * 记录上的客户名、供应商名里有关键字的：产品、成品库存按产品所属客户，订单按客户，采购单、到货单按供应商，送货单按客户。
 * 按现在的档案名称找（单据上记的是核对时的名称，客户改名后旧名称不再找得到）。生产任务、完工单上没有往来单位。
 * all 是这个模块全部记录的编号。
 */
const byParty: Partial<Record<IndexModule, (store: Store, p: Parties, all: readonly number[]) => readonly number[]>> = {
  products: (store, p, all) => ownedBy(salesReads.productOwners(store, all), p.customers),
  stock_items: (store, p, all) => {
    const items = operationsReads.stockDigestRows(store.db, all, []).filter((s) => s.product_id !== null);
    const owned = new Set(ownedBy(salesReads.productOwners(store, items.map((s) => Number(s.product_id))), p.customers));
    return items.filter((s) => owned.has(Number(s.product_id))).map((s) => s.id);
  },
  orders: (store, p, all) => ownedBy(salesReads.orderCustomers(store.db, all), p.customers),
  purchases: (store, p) => [...p.suppliers].flatMap((supplierId) => operationsReads.relatedPurchaseIds(store.db, { orderIds: [], supplierId })),
  arrival: (store, p) => flowReads.referencingDocuments(store, 'arrival', 'supplier_id', [...p.suppliers]),
  delivery: (store, p) => flowReads.referencingDocuments(store, 'delivery', 'customer_id', [...p.customers]),
};

/**
 * 按关键字筛目录（不分大小写）：单号或名称、内部编号、记录上的客户名或供应商名里有它的；空的关键字全留。
 * 往来单位只在有名称对得上的客户或供应商时才去找。
 */
export function searchIndex(store: Store, module: IndexModule, all: IndexEntry[], q: string): IndexEntry[] {
  const text = q.toLowerCase();
  if (!text) return all;
  const has = (s: string) => s.toLowerCase().includes(text);
  const matched = (found: readonly { id: number; name: string }[]) => new Set(found.filter((r) => has(r.name)).map((r) => r.id));
  const find = byParty[module];
  const parties = find && {
    customers: matched(operationsForAssistant.namedVersions(store, 'customers')),
    suppliers: matched(operationsForAssistant.namedVersions(store, 'suppliers')),
  };
  const viaParty = new Set(
    find && parties && (parties.customers.size || parties.suppliers.size) ? find(store, parties, all.map((r) => r.id)) : [],
  );
  return all.filter((r) => has(r.label) || String(r.id).includes(text) || viaParty.has(r.id));
}
