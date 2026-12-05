import type { rows } from '../../schema/rows.js';
/**
 * 财务事件的快照和从快照取出来的查询列：往来单位（种类、编号、名称）、单号、理论金额（含税）、缺不缺税率。
 * 这几列只由 eventColumns 从快照算、只由这里的两个函数和快照在同一句 SQL 里一起写，列就不会和快照对不上；
 * 单据明细子表 fin_event_lines 由 eventLines 从快照算，同两个函数随快照整组重写（明细永远等于快照，不按状态筛）。
 * 别的文件的 SQL 不许写 snapshot、这几列和明细（modules/finance/tests/finance-event-columns.test.ts 守着），
 * 升级步骤（modules/finance/schema/ 的 upgrade-events.ts 第 21 步、upgrade-event-lines.ts 明细那一步）回填时按同一个取法。
 * 上一条（previous_event_id、previous_status）和单据金额（document_cents）不在快照里，只存在列里。
 */
import type { DatabaseSync } from 'node:sqlite';
import type { z } from 'zod';
import { documentNumber, snapshotText, type EventSnapshot } from './source-snapshot.js';
import { partyKinds } from '../base/stored-values.js';

type EventRow = z.output<typeof rows.fin_events>;
const [customer, supplier] = partyKinds;

/** 快照和从它算出来的几列（写库的值；快照是核对过结构的 JSON 文字） */
export function eventColumns(snapshot: EventSnapshot) {
  const doc = snapshot.doc;
  // 送货单只有客户、到货单只有供应商；完工、盘点和启用前的 {} 没有往来单位
  const party: { kind: (typeof partyKinds)[number]; id: string } | null =
    doc?.customerId != null
      ? { kind: customer, id: String(doc.customerId) }
      : doc?.supplierId != null
        ? { kind: supplier, id: String(doc.supplierId) }
        : null;
  return {
    snapshot: snapshotText(snapshot),
    party_kind: party?.kind ?? null,
    party_id: party?.id ?? null,
    party_name: doc?.customerName ?? doc?.supplierName ?? null,
    source_number: documentNumber(doc),
    theoretical_cents: snapshot.theoretical?.gross ?? null,
    missing_tax: snapshot.missing?.includes('tax') ? 1 : 0,
  };
}
export type EventColumns = ReturnType<typeof eventColumns>;

/**
 * 快照里的单据明细逐行取出来的 fin_event_lines（不含事件编号）：行号是 doc.lines 的下标，
 * 订单、订单明细、产品（送货）、采购明细（到货）照抄，金额取同一下标的 money.lines[i].net（没有金额是 null）。
 * 完工、盘点和启用前的 {} 没有明细。
 */
export function eventLines(snapshot: EventSnapshot) {
  return (snapshot.doc?.lines ?? []).map((line, i) => ({
    line_index: i,
    order_id: line.orderId ?? null,
    order_line_id: line.orderLineId ?? null,
    product_id: line.productId ?? null,
    purchase_line_id: line.purchaseLineId ?? null,
    net_cents: snapshot.money?.lines[i]?.net ?? null,
  }));
}

/** 按快照重写一条事件的明细：整组删了再逐行插（在调用方的写事务里） */
function writeEventLines(db: DatabaseSync, id: number, snapshot: EventSnapshot) {
  db.prepare('DELETE FROM fin_event_lines WHERE event_id=?').run(id);
  const insert = db.prepare(
    `INSERT INTO fin_event_lines(event_id,line_index,order_id,order_line_id,product_id,purchase_line_id,net_cents)
    VALUES(?,?,?,?,?,?,?)`,
  );
  for (const l of eventLines(snapshot))
    insert.run(id, l.line_index, l.order_id, l.order_line_id, l.product_id, l.purchase_line_id, l.net_cents);
}

/** 新记一条事件时另给的列：来源、状态和金额，被它接手的上一条（编号和当时的状态），同步时按单据内容算出的金额 */
type NewEvent = Pick<EventRow, 'source_kind' | 'source_id' | 'event_type' | 'source_version' | 'source_hash' | 'date' | 'status'> &
  Partial<Pick<EventRow, 'amount_cents' | 'problem' | 'revenue_recognition' | 'document_cents'>> & {
    previous?: Pick<EventRow, 'id' | 'status'>;
  };

/** 新记一条事件（快照、它的几列和明细一起写），返回编号 */
export function insertEvent(db: DatabaseSync, event: NewEvent, snapshot: EventSnapshot) {
  const c = eventColumns(snapshot);
  const id = Number(
    db
      .prepare(
        `INSERT INTO fin_events(source_kind,source_id,event_type,source_version,source_hash,date,amount_cents,status,problem,
        revenue_recognition,previous_event_id,previous_status,document_cents,
        snapshot,party_kind,party_id,party_name,source_number,theoretical_cents,missing_tax)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        event.source_kind,
        event.source_id,
        event.event_type,
        event.source_version,
        event.source_hash,
        event.date,
        event.amount_cents ?? null,
        event.status,
        event.problem ?? null,
        event.revenue_recognition ?? null,
        event.previous?.id ?? null,
        event.previous?.status ?? null,
        event.document_cents ?? null,
        c.snapshot,
        c.party_kind,
        c.party_id,
        c.party_name,
        c.source_number,
        c.theoretical_cents,
        c.missing_tax,
      ).lastInsertRowid,
  );
  writeEventLines(db, id, snapshot);
  return id;
}

/** 换快照时同一句里能一起改的列；没给的不动（上一条一经记下不再改） */
const changeable = ['status', 'problem', 'amount_cents', 'voucher_id', 'source_version', 'source_hash', 'date', 'document_cents'] as const;
type EventChanges = Partial<Pick<EventRow, (typeof changeable)[number]>>;

/** 换一条事件的快照（连同它的几列和明细），同一句里改 changes 给的列，版本号加一 */
export function updateEventSnapshot(db: DatabaseSync, id: number, snapshot: EventSnapshot, changes: EventChanges = {}) {
  const c = eventColumns(snapshot);
  db.prepare(
    `UPDATE fin_events SET snapshot=?,party_kind=?,party_id=?,party_name=?,source_number=?,theoretical_cents=?,missing_tax=?,
    status=CASE WHEN ? THEN ? ELSE status END,
    problem=CASE WHEN ? THEN ? ELSE problem END,
    amount_cents=CASE WHEN ? THEN ? ELSE amount_cents END,
    voucher_id=CASE WHEN ? THEN ? ELSE voucher_id END,
    source_version=CASE WHEN ? THEN ? ELSE source_version END,
    source_hash=CASE WHEN ? THEN ? ELSE source_hash END,
    date=CASE WHEN ? THEN ? ELSE date END,
    document_cents=CASE WHEN ? THEN ? ELSE document_cents END,
    version=version+1 WHERE id=?`,
  ).run(
    c.snapshot,
    c.party_kind,
    c.party_id,
    c.party_name,
    c.source_number,
    c.theoretical_cents,
    c.missing_tax,
    ...changeable.flatMap((name) => [changes[name] === undefined ? 0 : 1, changes[name] ?? null]),
    id,
  );
  writeEventLines(db, id, snapshot);
}
