import type { Store } from '../../core/server/index.js';
import { isFlowKind, type FlowKind, type recordKinds } from '../../flow/shared/index.js';
import { flowForAdmin } from '../../flow/server/index.js';
import { operationsForAdmin, operationsReads } from '../../operations/server/index.js';
import type { RecordEntity } from '../../operations/shared/index.js';
import { salesReads, salesForAdmin } from '../../sales/server/index.js';

/*
 * 数据管理挑一页、按关键字搜用的目录：一个模块全部记录的编号和单号或名称，只读两三列、不组装视图。
 * 档案（客户、产品、供应商、库存品）按名称，订单、采购单和四种单据按单号；读法是各业务模块现成的轻量只读出口。
 * 搜索另按记录上的客户、供应商找（byParty 按现在的名称，storedNames 按单据上记的名称），和改成分页前列表在页面上搜的同几项：
 * 名称、单号、客户名、供应商名、内部编号。
 */

type IndexModule = (typeof recordKinds)[number];
/** 目录里的一条：编号和单号或名称 */
type IndexEntry = { id: number; label: string };

const named = (found: readonly { id: number; name: string }[]) => found.map((r) => ({ id: r.id, label: r.name }));
const numbered = (found: readonly { id: number; number: string }[]) => found.map((r) => ({ id: r.id, label: r.number }));
/** 档案、订单、采购单、库存品各按什么读 */
const entityIndex: { [E in RecordEntity]: (store: Store) => IndexEntry[] } = {
  customers: (store) => named(operationsForAdmin.namedVersions(store, 'customers')),
  products: (store) => named(operationsForAdmin.namedVersions(store, 'products')),
  suppliers: (store) => named(operationsForAdmin.namedVersions(store, 'suppliers')),
  stock_items: (store) => named(operationsForAdmin.namedVersions(store, 'stock_items')),
  orders: (store) => numbered(operationsForAdmin.numberedVersions(store, 'orders')),
  purchases: (store) => numbered(operationsForAdmin.numberedVersions(store, 'purchases')),
};
const documentIndex = (store: Store, kind: FlowKind) => numbered(flowForAdmin.documentVersions(store, kind));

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
 * 按现在的档案名称找；单据上记的名称另见 storedNames。生产任务、完工单上没有往来单位。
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
  arrival: (store, p) => flowForAdmin.referencingDocuments(store, 'arrival', 'supplier_id', [...p.suppliers]),
  delivery: (store, p) => flowForAdmin.referencingDocuments(store, 'delivery', 'customer_id', [...p.customers]),
};

/**
 * 单据上记的往来单位名里有关键字的（各业务模块在库里按名称筛）：订单存的客户名和供应方、采购单存的供应商名、
 * 到货单和送货单核对时记的供应商名、客户名。客户、供应商改名后，旧单据用改名前的名称也找得到（现在的名称见 byParty）。
 */
const storedNames: Partial<Record<IndexModule, (store: Store, q: string) => readonly number[]>> = {
  orders: (store, q) => salesForAdmin.orderIdsByStoredNames(store.db, q),
  purchases: (store, q) => operationsForAdmin.purchaseIdsBySupplierName(store.db, q),
  arrival: (store, q) => flowForAdmin.documentsByPartyName(store, 'arrival', q),
  delivery: (store, q) => flowForAdmin.documentsByPartyName(store, 'delivery', q),
};

/** 候选上的往来单位：订单记的客户、采购单记的供应商（编号） */
type PartyRef = { id: number; customerId?: unknown; supplierId?: unknown };
/**
 * 编辑窗关联候选上往来单位现在的名称（记录编号 → 名称）：订单按客户、采购单按供应商，别的模块没有。
 * 单据上记的是当时的名称，客户、供应商改名后按新名称搜到的旧单据，下拉本地再筛时要靠它认得新名称。
 */
export function currentPartyNames(store: Store, module: IndexModule, records: readonly PartyRef[]): Map<number, string> {
  const owner = (r: PartyRef) => (module === 'orders' ? r.customerId : module === 'purchases' ? r.supplierId : undefined);
  const pairs = records.flatMap((r) => {
    const id = owner(r);
    return typeof id === 'number' ? [[r.id, id] as const] : [];
  });
  if (!pairs.length) return new Map();
  const owners = pairs.map(([, id]) => id);
  const names = module === 'orders' ? salesReads.customerNames(store.db, owners) : operationsReads.supplierNames(store.db, owners);
  return new Map(pairs.flatMap(([id, party]) => {
    const name = names.get(party);
    return name === undefined ? [] : [[id, name] as const];
  }));
}

/**
 * 按关键字筛目录（不分大小写）：单号或名称、内部编号、记录上的客户名或供应商名（现在的名称和单据上记的名称）里有它的；
 * 空的关键字全留。按现在的名称只在有名称对得上的客户或供应商时才去找。
 */
export function searchIndex(store: Store, module: IndexModule, all: IndexEntry[], q: string): IndexEntry[] {
  const text = q.toLowerCase();
  if (!text) return all;
  const has = (s: string) => s.toLowerCase().includes(text);
  const matched = (found: readonly { id: number; name: string }[]) => new Set(found.filter((r) => has(r.name)).map((r) => r.id));
  const find = byParty[module];
  const parties = find && {
    customers: matched(operationsForAdmin.namedVersions(store, 'customers')),
    suppliers: matched(operationsForAdmin.namedVersions(store, 'suppliers')),
  };
  const viaParty = new Set([
    ...(find && parties && (parties.customers.size || parties.suppliers.size) ? find(store, parties, all.map((r) => r.id)) : []),
    ...(storedNames[module]?.(store, q) ?? []),
  ]);
  return all.filter((r) => has(r.label) || String(r.id).includes(text) || viaParty.has(r.id));
}
