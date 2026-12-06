import { useEffect, useState } from 'react';
import type { FlowDocView } from '../shared/index.js';
import { RecordKit, useLoad } from '../../core/web/index';
import { salesCatalogReads } from '../../sales/web/index';
import { operationsCatalogReads } from '../../operations/web/index';
import { readFlow, readFlowCatalog } from './flow-api';
import type { DeskData } from './lookups-api';

/*
 * 单据页的下拉只读没办完的订单、采购单、生产任务（lookups-api.ts）。这里补两样：
 * 单据挂着的（可能已办完）按编号补读，详情、核对窗、编辑窗、更正窗照样显示单号，原来挂的那张照样在下拉里；
 * 生产任务详情只读挂在这张任务上的完工记录；
 * 要补送已发完的订单、换挂到已到齐的采购单或已做完的生产任务时按单号搜，服务端只回最近的几张。
 */

/** 按单号搜最多回几张 */
const SEARCH_LIMIT = 20;

/** 补读回来的：单据挂着的订单、采购单、生产任务，生产任务名下的完工记录 */
export type RefLists = Pick<DeskData, 'orders' | 'purchases' | 'tasks' | 'productions'>;
/** 要补读的编号；productions 是要读完工记录的生产任务 */
type RefIds = { [K in keyof RefLists]: number[] };
const noRefs: RefLists = { orders: [], purchases: [], tasks: [], productions: [] };

/** 单据（或编辑窗里的副本）挂着谁：生产任务、送货明细挂订单，完工挂任务，到货明细挂采购单；登记过完工的任务读它的完工 */
type RefSource =
  | { kind: 'task'; orderIds: readonly number[]; id?: number; hasProduction?: boolean }
  | { kind: 'delivery'; lines: readonly { orderId?: number | null }[] }
  | { kind: 'production'; taskId?: number | null }
  | { kind: 'arrival'; lines: readonly { purchaseId?: number | null }[] };

const idsOf = (list: readonly (number | null | undefined)[]) =>
  [...new Set(list.filter((id): id is number => typeof id === 'number'))].sort((a, b) => a - b);

/** 这几张单据挂着的订单、采购单、生产任务的编号，要读完工记录的生产任务（去重、从小到大） */
export function refIdsOf(docs: readonly (RefSource | null | undefined)[]): RefIds {
  const orders: (number | null | undefined)[] = [],
    purchases: (number | null | undefined)[] = [],
    tasks: (number | null | undefined)[] = [],
    productions: (number | undefined)[] = [];
  for (const d of docs) {
    if (d?.kind === 'task') {
      orders.push(...d.orderIds);
      if (d.hasProduction) productions.push(d.id);
    }
    else if (d?.kind === 'delivery') orders.push(...d.lines.map((l) => l.orderId));
    else if (d?.kind === 'production') tasks.push(d.taskId);
    else if (d?.kind === 'arrival') purchases.push(...d.lines.map((l) => l.purchaseId));
  }
  return { orders: idsOf(orders), purchases: idsOf(purchases), tasks: idsOf(tasks), productions: idsOf(productions) };
}

const isTask = (d: FlowDocView): d is FlowDocView<'task'> => d.kind === 'task';
const isProduction = (d: FlowDocView): d is FlowDocView<'production'> => d.kind === 'production';

/** 按编号一张一张读（单据挂着的只有几张），完工记录按任务读；读不到的照常报错，不当作没挂 */
export async function readRefs(r: RefIds): Promise<RefLists> {
  const [orders, purchases, tasks, productions] = await Promise.all([
    Promise.all(r.orders.map((id) => salesCatalogReads.readOrder(id))),
    Promise.all(r.purchases.map((id) => operationsCatalogReads.readPurchase(id))),
    Promise.all(r.tasks.map(readFlow)),
    Promise.all(r.productions.map((task) => readFlowCatalog({ kind: 'production', task }))),
  ]);
  return { orders, purchases, tasks: tasks.filter(isTask), productions: productions.flat().filter(isProduction) };
}

/** 补读、搜到的放前面，后面接下拉原来的清单，同一张只留一次 */
export function withFound<T extends { id: number }>(first: readonly T[], rest: readonly T[]): T[] {
  const seen = new Set(first.map((x) => x.id));
  return [...first, ...rest.filter((x) => !seen.has(x.id))];
}

/**
 * 按编号补读这几张单据挂着的（业务变了跟着重读，已到货这类数要最新的）；没有要补读的不读。
 * ready：眼前补读到的就是这几张单据的（换了单据还在读时为假；业务变了重读时照常用上一份）。
 */
export function useRefs(docs: readonly (RefSource | null | undefined)[], revision: number) {
  const ids = refIdsOf(docs);
  const key = Object.values(ids).some((list) => list.length) ? JSON.stringify(ids) : null;
  const load = useLoad(key, () => readRefs(ids), revision);
  return { lists: key !== null && load.data ? load.data : noRefs, ready: key === null || !load.loading, error: load.error };
}

/** 按单号搜（打字停一会儿再搜）。这一次打开窗口里搜到过的都留着：选中的那张不会因为又搜了别的就从下拉里没了 */
function useFound<Q, T extends { id: number }>(query: Q | null, search: (query: Q) => Promise<T[]>) {
  const load = useLoad(
    query === null ? null : JSON.stringify(query),
    // 没有要搜的不会读（key 为 null）；这里只是让类型收窄
    () => (query === null ? Promise.resolve([]) : search(query)),
    undefined,
    RecordKit.READ_WAIT_MS,
  );
  const [found, setFound] = useState<T[]>([]);
  const latest = query === null ? null : load.data;
  useEffect(() => {
    if (latest) setFound((old) => withFound(latest, old));
  }, [latest]);
  return { found, searching: query !== null && load.loading, error: load.error, count: latest && !load.loading ? latest.length : null };
}

/** 补送：按单号（品名也行）找这个客户的订单，已发完的也找得到 */
export function useOrderSearch(customerId: number | null) {
  const [text, setText] = useState('');
  const q = text.trim();
  const found = useFound(customerId !== null && q ? { customerId, q } : null, (where) =>
    salesCatalogReads.findOrders({ ...where, limit: SEARCH_LIMIT }),
  );
  return { text, setText, ...found };
}

/** 换挂：按单号找生产任务，已做完的也找得到（服务端只回最近的 20 张） */
export function useTaskSearch() {
  const [text, setText] = useState('');
  const number = text.trim();
  const found = useFound(number ? { number } : null, (where) =>
    readFlowCatalog({ kind: 'task', ...where }).then((docs) => docs.filter(isTask)),
  );
  return { text, setText, ...found };
}

/** 换挂：按单号找这家供应商的采购单，已到齐的也找得到 */
export function usePurchaseSearch(supplierId: number | null) {
  const [text, setText] = useState('');
  const number = text.trim();
  const found = useFound(supplierId !== null && number ? { supplierId, number } : null, (where) =>
    operationsCatalogReads.findPurchases({ ...where, limit: SEARCH_LIMIT }),
  );
  return { text, setText, ...found };
}
