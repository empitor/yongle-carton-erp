/**
 * 收件建出的订单（收件视图里的 order）：从收件直接新建的记在收件上（order_id、order_number），
 * 转订单（AI）的按导入记录查（识别导入给的 InboxImportLinks，识别工作区删了导入记录照样在）。
 * 订单归档没有看基础的归档标记，永久删除没有看基础的墓碑；收件箱不读订单表。
 */
import { deletedRecords, type Store } from '../../core/server/index.js';
import type { InboxOrderRef } from '../shared/inbox.js';

/** 订单在归档标记和永久删除墓碑里的记录种类（客户产品订单登记的） */
const ORDER_ENTITY = 'orders';

/** 一份识别工作区导入出的订单（识别导入的导入记录；订单永久删除了只剩单号） */
export type ImportedOrder = { orderId: number; orderNumber: string; archived: boolean; permanentlyDeleted?: boolean };
/** 转订单（AI）的收件和订单之间的关联，由识别导入按导入记录给（只读） */
export type InboxImportLinks = {
  /** 这几份工作区导入出的订单，按工作区编号；没导入过的不在里面 */
  importedOrders(workspaceIds: readonly string[]): ReadonlyMap<string, ImportedOrder>;
  /** 导入出这张订单的工作区编号 */
  importSources(orderId: number): readonly string[];
};
/** 读订单关联要用的收件几列 */
type LinkColumns = { id: number; converted_ref: string | null; order_id: number | null; order_number: string | null };

/** 直接新建的订单：永久删除看墓碑，归档看归档标记（一次查这一批） */
function directOrders(store: Store, rows: readonly LinkColumns[]) {
  const linked = rows.flatMap((r) => (r.order_id !== null && r.order_number !== null ? [{ row: r.id, id: r.order_id, number: r.order_number }] : []));
  const ids = linked.map((l) => l.id);
  const archived = store.archivedAmong(ORDER_ENTITY, ids),
    gone = deletedRecords.among(store.db, ORDER_ENTITY, ids);
  return linked.map((l): [number, InboxOrderRef] => {
    const deleted = gone.has(l.id);
    return [l.row, { id: l.id, number: l.number, archived: !deleted && archived.has(l.id), deleted }];
  });
}

/** 转订单（AI）的：按转进去的工作区查导入记录 */
function importedOrders(rows: readonly LinkColumns[], records: InboxImportLinks) {
  const refs = rows.flatMap((r) => (r.order_id === null && r.converted_ref ? [{ row: r.id, ref: r.converted_ref }] : []));
  if (!refs.length) return [];
  const found = records.importedOrders([...new Set(refs.map((r) => r.ref))]);
  return refs.flatMap(({ row, ref }): [number, InboxOrderRef][] => {
    const o = found.get(ref);
    if (!o) return [];
    const deleted = !!o.permanentlyDeleted;
    return [[row, { id: o.orderId, number: o.orderNumber, archived: !deleted && o.archived, deleted }]];
  });
}

/** 这一批收件各自建出的订单，按收件编号；没有的不在里面 */
export function inboxOrders(store: Store, rows: readonly LinkColumns[], records: InboxImportLinks) {
  return new Map([...directOrders(store, rows), ...importedOrders(rows, records)]);
}
