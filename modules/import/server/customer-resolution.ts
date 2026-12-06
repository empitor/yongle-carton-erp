import { salesReads, salesForImport } from '../../sales/server/index.js';
import type { Store } from '../../core/server/index.js';
import { resolveCustomerCandidates } from '../shared/index.js';

/**
 * 按名字对应客户：名字一样、只差公司后缀、以前的订单用过这个名字，或者本批里已确认是同一家，才算同一家。
 * 相近的只列候选。要和全部客户比相似度，所以读一次全部客户（含归档，归档的标出来）。
 */
export function resolveImportCustomer(store: Store, name: string, confirmedCustomerIds: number[] = []) {
  const archived = store.archivedIds('customers');
  return resolveCustomerCandidates(
    salesReads.records(store).customers(true).map((c) => ({ ...c, archived: archived.has(c.id) })),
    name,
    salesForImport.historyCustomerIds(store, name),
    confirmedCustomerIds,
  );
}
