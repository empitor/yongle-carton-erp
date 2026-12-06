// 单据流转表主人夹具：为跨模块测试（如财务）构造已确认单据、改内容、撤销、删除、采购退货与损坏内容。
// 归表主人模块（modules/flow/tests/），封装 flow_documents / flow_refs / flow_sources / flow_receipt_keys / purchase_returns 的直接 SQL 和 document-store 写入；
// 别的模块的测试读单据行、关联、原件、退货也经这里。
import type { SQLInputValue, SQLOutputValue } from 'node:sqlite';
import { z } from 'zod';
import type { Actor, DeletionContext, Store } from '../../core/server/index.js';
import { many, nextAutoId, one } from '../../core/server/index.js';
import { registeredDeletion } from '../../lifecycle/tests/lifecycle-support-fixture.js';
import '../server/index.js';
import { flowColumns, flowDocumentContent, syncTaskProgress, writeFlowDocument } from '../server/documents/document-store.js';
/**
 * 只有服务端用、不在出口的几样（别的模块经插座 flowForFinanceFacts 的 financeContract 拿）：别的模块的测试按它们核对单据内容、
 * 按视图改好的单据取回内容、算财务来源指纹和逐行理论金额
 */
export { flowDocumentOfView, flowDocumentSchema } from '../server/documents/document-schema.js';
export { financeFingerprint } from '../server/documents/finance-source.js';
export { deliveryLineValue } from '../server/documents/document-value.js';
import { documentOf, storedDocument } from '../server/documents/read.js';
import { flowDocumentSchema } from '../server/documents/document-schema.js';
import type { FlowKind } from '../shared/index.js';
// 写进库里的单据内容（别的模块的测试按它算财务来源指纹）
export { flowDocumentContent } from '../server/documents/document-store.js';
import { rows } from '../../../tests/support/table-rows.js';

/** 造单据时内容里决定镜像列的几项（计划日、送达、订货单、更正关系；单据表的镜像列由 flowColumns 从这些算） */
export type MirroredFields = Omit<Parameters<typeof flowColumns>[0], 'kind'>;

const deletionContext = (who: Actor): DeletionContext => ({ actor: who, at: new Date().toISOString(), mark: {}, updated: () => [] });
/** 按库里的单据结构核对内容，交回核对过的单据 */
const checked = (kind: FlowKind, content: Record<string, unknown>) => flowDocumentSchema(kind).parse(content);

/** 单据和采购退货的测试变更：普通修改走 document-store，损坏数据和强制指定编号/时间由表主人封装 */
export function flowChanges(store: Store, who: Actor) {
  return {
    /**
     * 直接造一张已确认的单据：单据日期写进内容，按库里的单据结构核对后存核对过的内容，镜像列由 flowColumns 从内容算。
     * 只能写 SQL：document-store 的 insertFlowDocument 自己定编号和单号，测试要指定的编号、断言里写着 FICT-1 这样的单号；
     * 且不写 flow_refs，财务测试的单据可能挂着不存在的订单/库存品。生产任务的完工进度缓存照 document-store 写单据时那样跟着重算。
     */
    confirmed(kind: FlowKind, date: string, content: Record<string, unknown>, options: { id?: number; number?: string; at?: string } = {}) {
      const doc = checked(kind, { ...content, date }),
        id = options.id ?? nextAutoId(store.db, 'flow_documents'),
        at = options.at ?? date,
        c = flowColumns(doc);
      store.db
        .prepare(
          `INSERT INTO flow_documents(id,kind,number,date,status,planned_date,delivered_at,order_batch_id,correction_of,replaced_by,document,actor_id,actor_name,created_at,updated_at)
          VALUES(?,?,?,?,'confirmed',?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(
          id,
          kind,
          options.number ?? 'FICT-' + id,
          date,
          c.planned_date,
          c.delivered_at,
          c.order_batch_id,
          c.correction_of,
          c.replaced_by,
          JSON.stringify(flowDocumentContent(doc)),
          who.id,
          who.name,
          at,
          at,
        );
      syncTaskProgress(store, id, doc);
      return id;
    },
    /** 改单据内容里的一项（path 是 JSON 路径，值按 JSON 写），经 document-store 整份写回，版本号加一 */
    edit(id: number, path: string, value: unknown) {
      const row = one(
        store.db,
        rows.flow_documents.pick({ id: true, number: true, kind: true, document: true }),
        'SELECT id,number,kind,json_set(document,?,json(?)) AS document FROM flow_documents WHERE id=?',
        path,
        JSON.stringify(value),
        id,
      );
      if (!row) throw new Error('测试数据：没有单据 ' + id);
      writeFlowDocument(store, id, documentOf(row));
    },
    /** 整份换掉单据内容（按库里的单据结构核对），经 document-store 写回，版本号加一 */
    rewrite(id: number, content: Record<string, unknown>) {
      writeFlowDocument(store, id, checked(storedDocument(store, id).kind, content));
    },
    /**
     * 只要库里有这么一张单据（给识别导入、收件箱这类只看单据编号和状态的测试）：内容不按单据结构核对，默认 {"lines":[]}；
     * 计划日列取内容里的 plannedDate。可指定编号、单号、日期，返回单据编号。
     */
    bare(kind: FlowKind, status: string, options: { id?: number; number?: string; date?: string; document?: unknown; at?: string } = {}) {
      const id = options.id ?? nextAutoId(store.db, 'flow_documents'),
        at = options.at ?? new Date().toISOString(),
        document = JSON.stringify(options.document ?? { lines: [] });
      store.db
        .prepare(
          `INSERT INTO flow_documents(id,kind,number,date,status,planned_date,document,actor_id,actor_name,created_at,updated_at)
          VALUES(?,?,?,?,?,json_extract(?,'$.plannedDate'),?,?,?,?,?)`,
        )
        .run(id, kind, options.number ?? 'FICT-' + id, options.date ?? '2026-11-01', status, document, document, who.id, who.name, at, at);
      return id;
    },
    /** 单据撤销了：只改状态和版本（经 document-store），不写冲回流水 */
    reverse(id: number) {
      writeFlowDocument(store, id, storedDocument(store, id), { status: 'reversed' });
    },
    /** 单据被物理删除：走删除规则登记的语句（只删这一张，不连带别的） */
    remove(id: number) {
      registeredDeletion.remove(store, deletionContext(who), 'flow_documents', { __rowid: id });
    },
    /** 退货的撤销记在 at（撤销按现在记）：单据流转没有改退货更新时间的生产写法 */
    returnReversedAt(id: number, at: string) {
      store.db.prepare('UPDATE purchase_returns SET updated_at=? WHERE id=?').run(at, id);
    },
    /** 直接造一张已确认的采购退货（财务测试的到货单可能是直接造的、挂的库存品不存在） */
    purchaseReturn(r: { number: string; arrivalId: number; date: string; document: unknown; at: string }) {
      store.db
        .prepare(
          `INSERT INTO purchase_returns(number,arrival_id,date,status,document,actor_id,actor_name,created_at,updated_at)
          VALUES(?,?,?,'confirmed',?,?,?,?,?)`,
        )
        .run(r.number, r.arrivalId, r.date, JSON.stringify(r.document), who.id, who.name, r.at, r.at);
    },
    /**
     * 有人直接改了库：把单据或采购退货内容里的一项改成任意值（可以不合结构），版本号不动。
     * 测“读不出来的单据”和“在库里原处改好”需要构造损坏数据。
     */
    tamper(table: 'flow_documents' | 'purchase_returns', id: SQLOutputValue, path: string, value: unknown) {
      store.db.prepare('UPDATE ' + table + ' SET document=json_set(document,?,json(?)) WHERE id=?').run(path, JSON.stringify(value), id);
    },
  };
}

/** 写入送货单原件的识别文档 JSON，供到货助手测试预置识别结果 */
export function setSourceDocument(store: Store, id: string, document: unknown) {
  store.db.prepare('UPDATE flow_sources SET document=? WHERE id=?').run(JSON.stringify(document), id);
}

/** 检查单据表中是否还存在指定编号的记录（不经业务视图、不含归档判断） */
export function flowDocumentExists(store: Store, id: number) {
  return !!store.db.prepare('SELECT 1 FROM flow_documents WHERE id=?').get(id);
}

/** 批量造已确认送货单和单据关联（不经单据保存，用于测读取语句条数不随订单量增长） */
export function seedBulkDeliveries(
  store: Store,
  customerId: number,
  stockId: number,
  items: readonly { orderId: number; lineId: number }[],
) {
  const db = store.db;
  const insertFlow = db.prepare(
    "INSERT INTO flow_documents(kind,number,date,planned_date,status,document,actor_id,actor_name,created_at,updated_at) VALUES('delivery',?,'2026-10-06','2026-10-06','confirmed',?,'t','t','t','t')",
  );
  const insertRef = db.prepare('INSERT INTO flow_refs(document_id,order_id,order_line_id,stock_id) VALUES(?,?,?,?)');
  db.exec('BEGIN');
  try {
    for (const { orderId, lineId } of items) {
      const document = JSON.stringify({
        date: '2026-10-06',
        plannedDate: '2026-10-06',
        customerId,
        lines: [{ orderId, orderLineId: lineId, stockId, quantity: '1' }],
      });
      insertRef.run(Number(insertFlow.run('SH-' + orderId, document).lastInsertRowid), orderId, lineId, stockId);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/** 单据（flow_documents）那一行的全部列，含镜像列和内容 JSON 文字；没有是 undefined（核对“删掉了”） */
export const flowDocumentRow = (store: Store, id: number) => one(store.db, rows.flow_documents, 'SELECT * FROM flow_documents WHERE id=?', id);

/** 符合条件的单据行（全部列，按编号）：某种单据、某张原单的替代单、某个状态；条数用 .length */
export function flowDocumentRows(store: Store, filter: { kind?: FlowKind; correctionOf?: number; status?: string } = {}) {
  return many(store.db, rows.flow_documents, 'SELECT * FROM flow_documents ORDER BY id').filter(
    (d) =>
      (filter.kind === undefined || d.kind === filter.kind) &&
      (filter.correctionOf === undefined || d.correction_of === filter.correctionOf) &&
      (filter.status === undefined || d.status === filter.status),
  );
}

/** 单据关联（flow_refs）：某张单据的、引用某个库存品的；都不给是全部（按单据编号） */
export function flowRefRows(store: Store, filter: { documentId?: number; stockId?: number } = {}) {
  return many(store.db, rows.flow_refs, 'SELECT * FROM flow_refs ORDER BY document_id,rowid').filter(
    (r) => (filter.documentId === undefined || r.document_id === filter.documentId) && (filter.stockId === undefined || r.stock_id === filter.stockId),
  );
}

/** 到货单号查重键（flow_receipt_keys）全部行 */
export const receiptKeyRows = (store: Store) => many(store.db, rows.flow_receipt_keys, 'SELECT * FROM flow_receipt_keys ORDER BY rowid');

/** 采购退货（purchase_returns）全部列，按编号；条数用 .length */
export const purchaseReturnRows = (store: Store) => many(store.db, rows.purchase_returns, 'SELECT * FROM purchase_returns ORDER BY id');

/** 送货单原件（flow_sources）那一行的全部列（含原文件 bytes）；没有是 undefined */
export const flowSourceRow = (store: Store, id: string) => one(store.db, rows.flow_sources, 'SELECT * FROM flow_sources WHERE id=?', id);

/** 有人直接从库里删了一张单据和它的关联（不走删除规则、不留记录；区别于 flowChanges().remove） */
export function dropFlowDocument(store: Store, id: number) {
  store.db.prepare('DELETE FROM flow_refs WHERE document_id=?').run(id);
  store.db.prepare('DELETE FROM flow_documents WHERE id=?').run(id);
}

/**
 * 直接往库里放一份到货原件（给识别导入测原件的各种状态）：内容不按原件结构核对、登记时间可指定，
 * 区别于出口 flowForImport.insertSource（核对内容、登记时间按现在）。
 */
export function rawSource(
  store: Store,
  s: { id: string; fileName: string; hash: string; format: string; bytes: Uint8Array; document: unknown; actorId: string; at: string },
) {
  store.db
    .prepare('INSERT INTO flow_sources(id,kind,file_name,hash,format,bytes,document,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(s.id, 'arrival', s.fileName, s.hash, s.format, s.bytes, JSON.stringify(s.document), s.actorId, s.at);
}

/** 有人直接改了原件文件内容（flow_sources.bytes），哈希不动：测识别前的完整性核对 */
export function tamperSourceBytes(store: Store, id: string, bytes: Uint8Array) {
  store.db.prepare('UPDATE flow_sources SET bytes=? WHERE id=?').run(bytes, id);
}

/** 有人直接改了库：去掉单据内容里的一项（path 是 JSON 路径，如 '$.lines[0].stockedQuantity'），版本号不动；测“老数据缺这一项” */
export function stripFlowDocumentKey(store: Store, id: number, path: string) {
  store.db.prepare('UPDATE flow_documents SET document=json_remove(document,?) WHERE id=?').run(path, id);
}

/** 有人直接改了库：把采购退货的状态改成 status（confirmed / reversed），版本号不动、不动库存；造生产入口到不了的状态组合 */
export function forceReturnStatus(store: Store, id: number, status: 'confirmed' | 'reversed') {
  store.db.prepare('UPDATE purchase_returns SET status=? WHERE id=?').run(status, id);
}

/** 有人直接改了库：去掉一张单据挂厂区的关联（flow_refs 里 site_id 不空的），造升级第 25 步没挂上厂区的老单 */
export function dropSiteRefs(store: Store, documentId: number) {
  store.db.prepare('DELETE FROM flow_refs WHERE document_id=? AND site_id IS NOT NULL').run(documentId);
}

/** 抄单据时换掉的指向：内容和关联里的订单、订单明细、生产任务、采购单、采购明细换成这几个编号 */
export type CopiedLinks = { order: number; line: number; task: number; purchase: number; purchaseLine: number };

const linkKeys: Record<string, keyof CopiedLinks> = {
  orderId: 'order',
  orderLineId: 'line',
  taskId: 'task',
  purchaseId: 'purchase',
  purchaseLineId: 'purchaseLine',
};
/** 单据内容里指向订单、明细、任务、采购的几项（orderIds 整个换成 [links.order]）换成 links 里的 */
const relinked = (text: string, links: CopiedLinks) =>
  JSON.stringify(JSON.parse(text), (key: string, value: unknown) => {
    if (key === 'orderIds') return [links.order];
    const target = linkKeys[key];
    return target && typeof value === 'number' ? links[target] : value;
  });

/**
 * 造历史数据（不经单据保存，量读测试把表撑大）：把一张单据照抄一份，单号后面加 suffix，返回新编号。
 * 给 date：单据日期挪到这天，有计划日的计划日（列和内容里的 plannedDate）也挪过去；
 * 给 links：内容里指向的订单、明细、任务、采购换成 links 里的，并照抄它的关联（flow_refs，指向同样换掉）；不给 links 不抄关联。
 */
export function copyFlowDocument(store: Store, id: number, suffix: string, options: { date?: string; links?: CopiedLinks } = {}) {
  const row = flowDocumentRow(store, id);
  if (!row) throw new Error('测试数据：没有单据 ' + id);
  const set: Record<string, SQLInputValue> = { number: row.number + suffix };
  let document = row.document;
  if (options.date !== undefined) {
    set.date = options.date;
    if (row.planned_date !== null) {
      set.planned_date = options.date;
      document = JSON.stringify({ ...JSON.parse(document), plannedDate: options.date });
    }
  }
  set.document = options.links ? relinked(document, options.links) : document;
  const columns = many(store.db, z.object({ name: z.string() }), 'PRAGMA table_info(flow_documents)')
    .map((c) => c.name)
    .filter((c) => c !== 'id');
  const values = columns.map((c) => (Object.hasOwn(set, c) ? '?' : c));
  const params = columns.flatMap((c) => (Object.hasOwn(set, c) ? [set[c]] : []));
  const copied = Number(
    store.db
      .prepare(`INSERT INTO flow_documents(${columns.join(',')}) SELECT ${values.join(',')} FROM flow_documents WHERE id=?`)
      .run(...params, id).lastInsertRowid,
  );
  const to = options.links;
  if (to)
    store.db
      .prepare(
        `INSERT INTO flow_refs(document_id,customer_id,supplier_id,product_id,order_id,order_line_id,purchase_id,purchase_line_id,stock_id,task_id,site_id)
        SELECT ?,customer_id,supplier_id,product_id,iif(order_id IS NULL,NULL,?),iif(order_line_id IS NULL,NULL,?),
          iif(purchase_id IS NULL,NULL,?),iif(purchase_line_id IS NULL,NULL,?),stock_id,iif(task_id IS NULL,NULL,?),site_id
        FROM flow_refs WHERE document_id=?`,
      )
      .run(copied, to.order, to.line, to.purchase, to.purchaseLine, to.task, id);
  return copied;
}

/** 虚构故障：删单据关联（flow_refs）时库报“虚构：删单据关联失败”（测连带改单据半路出错整笔退回）；交回撤掉故障的函数 */
export function failFlowRefDelete(store: Store) {
  store.db.exec("CREATE TRIGGER fail_flow_ref_delete BEFORE DELETE ON flow_refs BEGIN SELECT RAISE(ABORT,'虚构：删单据关联失败'); END");
  return () => store.db.exec('DROP TRIGGER fail_flow_ref_delete');
}

/** 虚构故障：改单据行（flow_documents）时库报“虚构：改单据失败”（测改订单连带拆单半路出错全部回滚）；交回撤掉故障的函数 */
export function failFlowDocumentUpdate(store: Store) {
  store.db.exec("CREATE TRIGGER fail_flow_document_update BEFORE UPDATE ON flow_documents BEGIN SELECT RAISE(ABORT,'虚构：改单据失败'); END");
  return () => store.db.exec('DROP TRIGGER fail_flow_document_update');
}
