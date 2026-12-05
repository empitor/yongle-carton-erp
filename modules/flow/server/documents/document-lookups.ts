import { rows } from '../../schema/rows.js';
import type { FlowKind } from '../../shared/index.js';
import { z } from 'zod';
import type { Store } from '../../../core/server/index.js';
import { archivedAmongEach, many } from '../../../core/server/index.js';
import { flowEntity, flowKinds, flowStatus } from '../../shared/index.js';

/*
 * 单据流转的轻量只读：按编号或条件只取关联编号、版本号、单号等，不组装单据视图。
 * 给上层查关联、核对版本、列表补名字用；要单据的样子读 FlowService 的 list、get。
 */

const PRODUCTION: FlowKind = 'production',
  ARRIVAL: FlowKind = 'arrival';
const versionRow = rows.flow_documents
  .pick({ id: true, version: true, number: true })
  .extend({ kind: z.enum(flowKinds) });
const versionSelect = 'SELECT id,version,number,kind FROM flow_documents';

/** 带上归档没有：几种单据的归档标记一句读完（归档标记按 flowEntity(种类) 记） */
function withArchived(store: Store, found: z.output<typeof versionRow>[]) {
  if (!found.length) return [];
  const key = (entity: string, id: number) => JSON.stringify([entity, id]);
  const scopes = flowKinds.map((kind) => [flowEntity(kind), found.filter((r) => r.kind === kind).map((r) => r.id)] as const);
  const archived = new Set(archivedAmongEach(store.db, scopes).map((r) => key(r.entity, r.record_id)));
  return found.map(({ kind, ...r }) => ({ ...r, archived: Number(archived.has(key(flowEntity(kind), r.id))) }));
}

/** 单据的版本号（含归档的），按编号排；不给种类就是全部 */
export function documentVersions(store: Store, kind?: FlowKind) {
  const found = kind
    ? many(store.db, versionRow, versionSelect + ' WHERE kind=? ORDER BY id', kind)
    : many(store.db, versionRow, versionSelect + ' ORDER BY id');
  return withArchived(store, found);
}

/** 待入库的完工单版本：登记时不动生产任务版本，确认卡片也要核对这些单据。 */
export function pendingCompletionVersions(store: Store) {
  return withArchived(store, many(
    store.db, versionRow, versionSelect + ' WHERE kind=? AND status=? ORDER BY id', PRODUCTION, flowStatus.draft,
  ));
}

const arrivalHead = rows.flow_documents.pick({ id: true, number: true, status: true });
const idRow = rows.flow_documents.pick({ id: true });

const pendingDelivery = idRow.extend({ site_id: z.number().nullable() });
/**
 * 这个客户的待送货单（包含已归档的，只要还能恢复为待送货就算）和挂的厂区（没挂是 null），按编号排：
 * 客户名称或厂区资料变更时，用它找需要更新快照的待送货单。
 */
export function pendingDeliveriesOfCustomer(store: Store, customerId: number) {
  return many(
    store.db, pendingDelivery,
    `SELECT d.id,s.site_id
     FROM flow_documents d LEFT JOIN flow_refs s ON s.document_id=d.id AND s.site_id IS NOT NULL
     WHERE d.kind='delivery' AND d.status=?
       AND d.id IN (SELECT document_id FROM flow_refs WHERE customer_id=?)
     ORDER BY d.id`,
    flowStatus.draft, customerId,
  ).map((d) => ({ id: d.id, siteId: d.site_id }));
}

/** 待送货单用了这些厂区就不能删除（包括已归档、还能恢复的待送货单）。 */
export function pendingDeliveryNumbers(store: Store, siteIds: readonly number[]) {
  const numberRow = rows.flow_documents.pick({ number: true });
  return many(
    store.db, numberRow,
    `SELECT d.number FROM flow_refs r JOIN flow_documents d ON d.id=r.document_id
     WHERE r.site_id IN (SELECT value FROM json_each(?)) AND d.kind='delivery' AND d.status=? ORDER BY d.id`,
    JSON.stringify(siteIds), flowStatus.draft,
  ).map(({ number }) => number);
}

/**
 * 按 flow_refs 索引取关联单据编号。详情的关联业务和改订单的单据连带按各自的规则核对查到的单据；
 * 数据管理按客户名、供应商名搜送货单、到货单按 customer_id、supplier_id 找。每列一句整句（列名不拼进 SQL）。
 */
export function referencingDocuments(
  store: Store,
  kind: 'arrival' | 'task' | 'production' | 'delivery',
  column: 'order_id' | 'task_id' | 'purchase_line_id' | 'customer_id' | 'supplier_id',
  ids: readonly number[],
) {
  if (!ids.length) return [];
  const list = JSON.stringify(ids), db = store.db;
  const select = 'SELECT id FROM flow_documents WHERE kind=? AND id IN ';
  const found = column === 'order_id'
    ? many(db, idRow, select + '(SELECT document_id FROM flow_refs WHERE order_id IN (SELECT value FROM json_each(?)))', kind, list)
    : column === 'task_id'
      ? many(db, idRow, select + '(SELECT document_id FROM flow_refs WHERE task_id IN (SELECT value FROM json_each(?)))', kind, list)
      : column === 'purchase_line_id'
        ? many(db, idRow, select + '(SELECT document_id FROM flow_refs WHERE purchase_line_id IN (SELECT value FROM json_each(?)))', kind, list)
        : column === 'customer_id'
          ? many(db, idRow, select + '(SELECT document_id FROM flow_refs WHERE customer_id IN (SELECT value FROM json_each(?)))', kind, list)
          : many(db, idRow, select + '(SELECT document_id FROM flow_refs WHERE supplier_id IN (SELECT value FROM json_each(?)))', kind, list);
  return found.map((r) => r.id);
}

/**
 * 单据内容里记的往来单位名（送货单的客户、到货单的供应商；核对时写下的，改名不回写）里有这段文字的单据编号（含归档的）：
 * 数据管理按客户、供应商改名前的名称找单据。不分大小写照 JS 的转小写（基础装的 unicode_lower，全角字母也算）；
 * 每种一句整句（路径不拼进 SQL）。
 */
export function documentsByPartyName(store: Store, kind: 'arrival' | 'delivery', text: string) {
  const sql =
    kind === 'delivery'
      ? "SELECT id FROM flow_documents WHERE kind='delivery' AND instr(unicode_lower(document->>'$.customerName'),?)>0"
      : "SELECT id FROM flow_documents WHERE kind='arrival' AND instr(unicode_lower(document->>'$.supplierName'),?)>0";
  return many(store.db, idRow, sql, text.toLowerCase()).map((r) => r.id);
}

/** 单号里含这段文字的这类单据（含已办完、归档的），最近的在前，最多 limit 张：下拉里按单号找已办完的单据 */
export function documentsByNumber(store: Store, kind: FlowKind, text: string, limit: number) {
  const sql = 'SELECT id FROM flow_documents WHERE kind=? AND instr(lower(number),lower(?))>0 ORDER BY id DESC LIMIT ?';
  return many(store.db, idRow, sql, kind, text, limit).map((r) => r.id);
}

/**
 * 到货单（含归档的）的单号、状态和锁没锁（已确认、取消、撤销的不能再改），按编号批量取：
 * 识别导入的文件列表、换识别类型前看锁没锁用。找不到的不在结果里。
 */
export function arrivalHeads(store: Store, ids: readonly number[]) {
  const found = ids.length
    ? many(
        store.db,
        arrivalHead,
        'SELECT id,number,status FROM flow_documents WHERE kind=? AND id IN (SELECT value FROM json_each(?))',
        ARRIVAL,
        JSON.stringify(ids),
      )
    : [];
  return new Map(found.map((r) => [r.id, { number: r.number, status: r.status, locked: r.status !== flowStatus.draft }]));
}

/** 识别原件的文件名：原件编号 → 文件名 */
export function sourceFileNames(store: Store, ids: readonly string[]) {
  if (!ids.length) return new Map<string, string>();
  const found = many(
    store.db,
    rows.flow_sources.pick({ id: true, file_name: true }),
    'SELECT id,file_name FROM flow_sources WHERE id IN (SELECT value FROM json_each(?))',
    JSON.stringify(ids),
  );
  return new Map(found.map((s) => [s.id, s.file_name]));
}
