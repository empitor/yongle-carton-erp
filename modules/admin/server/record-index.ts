import type { Store } from '../../core/server/index.js';
import { managedAdapters, type ManagedModule, type ManagedRecord } from './record-adapters.js';
import type { IndexEntry } from './sockets/record-adapters.js';

/*
 * 数据管理挑一页、按关键字搜用的目录：一个模块全部记录的编号和单号或名称，只读两三列、不组装视图。
 * 档案（客户、产品、供应商、库存品）按名称，订单、采购单和四种单据按单号；读法在各业务模块的记录适配里（index）。
 * 搜索另按记录上的客户、供应商找（适配的 byParty 按现在的名称，storedNames 按单据上记的名称），和改成分页前列表在页面上搜的同几项：
 * 名称、单号、客户名、供应商名、内部编号。
 */

/** 一个模块的目录，按编号从新到旧（数据管理列表、关联候选同一个先后） */
export function recordIndex(store: Store, module: ManagedModule): IndexEntry[] {
  return managedAdapters[module].index(store).sort((a, b) => b.id - a.id);
}

/**
 * 编辑窗关联候选上往来单位现在的名称（记录编号 → 名称）：订单按客户、采购单按供应商（适配的 party），别的模块没有。
 * 单据上记的是当时的名称，客户、供应商改名后按新名称搜到的旧单据，下拉本地再筛时要靠它认得新名称。
 */
export function currentPartyNames(store: Store, module: ManagedModule, records: readonly ManagedRecord[]): Map<number, string> {
  const { party } = managedAdapters[module];
  const pairs = party
    ? records.flatMap((r) => {
        const id = party.of(r);
        return typeof id === 'number' ? [[r.id, id] as const] : [];
      })
    : [];
  if (!party || !pairs.length) return new Map();
  const names = party.names(store, pairs.map(([, id]) => id));
  return new Map(pairs.flatMap(([id, owner]) => {
    const name = names.get(owner);
    return name === undefined ? [] : [[id, name] as const];
  }));
}

/**
 * 按关键字筛目录（不分大小写）：单号或名称、内部编号、记录上的客户名或供应商名（现在的名称和单据上记的名称）里有它的；
 * 空的关键字全留。按现在的名称只在有名称对得上的客户或供应商时才去找（客户、供应商的名称取各自目录）。
 * 生产任务、完工单上没有往来单位。
 */
export function searchIndex(store: Store, module: ManagedModule, all: IndexEntry[], q: string): IndexEntry[] {
  const text = q.toLowerCase();
  if (!text) return all;
  const has = (s: string) => s.toLowerCase().includes(text);
  const matched = (found: readonly IndexEntry[]) => new Set(found.filter((r) => has(r.label)).map((r) => r.id));
  const { byParty, storedNames } = managedAdapters[module];
  const parties = byParty && {
    customers: matched(managedAdapters.customers.index(store)),
    suppliers: matched(managedAdapters.suppliers.index(store)),
  };
  const viaParty = new Set([
    ...(byParty && parties && (parties.customers.size || parties.suppliers.size) ? byParty(store, parties, all.map((r) => r.id)) : []),
    ...(storedNames?.(store, q) ?? []),
  ]);
  return all.filter((r) => has(r.label) || String(r.id).includes(text) || viaParty.has(r.id));
}
