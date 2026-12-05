// 单据流转表主人夹具：为跨模块测试（如财务）构造已确认单据、改内容、撤销、删除、采购退货与损坏内容。
// 归表主人模块（modules/flow/tests/），封装 flow_documents / purchase_returns 的直接 SQL 和 document-store 写入。
import type { SQLOutputValue } from 'node:sqlite';
import type { Actor, DeletionContext, Store } from '../../core/server/index.js';
import { deletionOps, nextAutoId, one } from '../../core/server/index.js';
import '../server/index.js';
import { flowColumns, writeFlowDocument } from '../server/documents/document-store.js';
import { documentOf, storedDocument } from '../server/documents/read.js';
import { refreshTaskProgress } from '../server/documents/task-progress.js';
import { flowDocumentContent, flowDocumentSchema, type FlowKind } from '../shared/index.js';
import { rows } from '../../../tests/support/table-rows.js';

/** 造单据时内容里决定镜像列的几项（计划日、送达、订货单、更正关系；单据表的镜像列由 flowColumns 从这些算） */
export type MirroredFields = Omit<Parameters<typeof flowColumns>[0], 'kind'>;

const deletionContext = (who: Actor): DeletionContext => ({ actor: who, at: new Date().toISOString(), mark: {}, updated: () => [] });

/** 单据和采购退货的测试变更：普通修改走 document-store，损坏数据和强制指定编号/时间由表主人封装 */
export function flowChanges(store: Store, who: Actor) {
  const checked = (kind: FlowKind, content: Record<string, unknown>) => flowDocumentSchema(kind).parse(content);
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
      if (doc.kind === 'task') refreshTaskProgress(store, [id]);
      if (doc.kind === 'production') refreshTaskProgress(store, [doc.taskId], id);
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
    /** 单据撤销了：只改状态和版本（经 document-store），不写冲回流水 */
    reverse(id: number) {
      writeFlowDocument(store, id, storedDocument(store, id), { status: 'reversed' });
    },
    /** 单据被物理删除：走删除规则登记的语句（只删这一张，不连带别的） */
    remove(id: number) {
      deletionOps.remove(store, deletionContext(who), 'flow_documents', { __rowid: id });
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
