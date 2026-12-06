import { rows } from '../../schema/rows.js';
/** 凭证的读：凭证和分录、凭证详情（来源单据、红冲关系、来源记录的叫法）、凭证列表、分录转回输入格式。 */
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { auxiliaryKinds, financeRecordNames, periodSchema } from '../../shared/index.js';
import type { FinanceEntry } from '../base/query.js';
import { clampPage, count, many, one, parsePaging, parseStoredJson } from '../../../core/server/index.js';
import { financeError } from '../base/core.js';
import { voucherStatuses } from '../base/stored-values.js';
import { recordKind, sourceNumber } from '../parties/obligation-sql.js';

const statusSchema = z.enum(voucherStatuses);
/** 凭证头一行（状态收窄成存进库的那几种） */
const voucherHeader = rows.fin_vouchers.extend({ status: statusSchema });
/** 分录一行（辅助项种类收窄成科目辅助项那几种） */
const voucherLine = rows.fin_entries.extend({ auxiliary_kind: z.enum(auxiliaryKinds).nullable() });
/** 凭证头和分录：读凭证、各处生成凭证的写入结果都是它 */
export const voucherRecordSchema = z.object({ header: voucherHeader, entries: z.array(voucherLine) });
export type VoucherRecord = z.output<typeof voucherRecordSchema>;

/** 凭证头和分录 */
export function voucherRecord(db: DatabaseSync, id: number): VoucherRecord {
  const header = one(db, voucherHeader, 'SELECT * FROM fin_vouchers WHERE id=?', id);
  if (!header) financeError('凭证不存在。', 404);
  const entries = many(db, voucherLine, 'SELECT * FROM fin_entries WHERE voucher_id=? ORDER BY position', id);
  return { header, entries };
}

/** 凭证来源里没有单号的记录：种类（收付款类型、保证金的哪一笔、利息）、日期、金额（分） */
export const moduleRecordRow = z.object({ kind: z.string(), date: z.string(), amount: z.number() });

/**
 * 保证金、压款利息凭证 v（表别名）来源记录的 SQL（JSON 文字 {kind,date,amount}，按 moduleRecordRow 读；别的凭证是 NULL）：
 * 保证金的退回、转抵凭证也挂在保证金上（module_id 是保证金），按凭证找到那次退回、转抵，取它自己的日期和金额，
 * kind 写 deposit_refund、deposit_apply；保证金本身那张写 deposit，利息写 interest（叫法见 financeRecordNames）。
 * 凭证“来源”和对账单都按它写“叫法 月-日 金额”。
 */
export const financeRecordSql = (v: string) => `CASE ${v}.module_source
  WHEN 'deposit' THEN coalesce(
    (SELECT json_object('kind',CASE WHEN da.kind='refund' THEN 'deposit_refund' ELSE 'deposit_apply' END,
      'date',da.date,'amount',da.amount_cents) FROM fin_deposit_actions da WHERE da.deposit_id=${v}.module_id AND da.voucher_id=${v}.id),
    (SELECT json_object('kind','deposit','date',d.date,'amount',d.amount_cents) FROM fin_deposits d WHERE d.id=${v}.module_id))
  WHEN 'interest' THEN
    (SELECT json_object('kind','interest','date',i.date,'amount',i.amount_cents) FROM fin_interest i WHERE i.id=${v}.module_id)
  END`;

/**
 * 凭证“来源”里没有单号的记录（收付款、保证金、压款利息）：界面写“收客户款 11-12 100.00”，不露内部编号。
 * 收付款的 kind 是收付款类型，保证金、利息见 financeRecordSql。
 */
export function moduleRecord(db: DatabaseSync, module: string, moduleId: number | null, voucherId: number) {
  if (moduleId == null) return null;
  if (module === 'purchase_return') return purchaseReturnRecord(db, voucherId);
  if (module === 'cash')
    return one(db, moduleRecordRow, 'SELECT kind,date,amount_cents AS amount FROM fin_cash_documents WHERE id=?', moduleId) ?? null;
  const text = one(db, recordText, `SELECT ${financeRecordSql('v')} AS record FROM fin_vouchers v WHERE v.id=?`, voucherId)?.record;
  return text == null ? null : parseStoredJson(moduleRecordRow, text, '凭证 ' + voucherId + ' 的来源记录');
}
const recordText = z.object({ record: z.string().nullable() });

/** 采购退货暂估的三种凭证摘要开头的叫法（financeRecordNames 里的），按摘要分 */
const purchaseReturnKinds = ['return_reduce', 'return_restore', 'return_restore_undo'] as const;
const returnVoucherRow = z.object({ description: z.string(), date: z.string(), amount: z.number() });
/** 采购退货暂估凭证的来源记录：退货冲暂估、退货撤销恢复暂估、撤销恢复暂估（红冲恢复凭证），凭证自己的日期和借方合计 */
function purchaseReturnRecord(db: DatabaseSync, voucherId: number) {
  const v = one(
    db,
    returnVoucherRow,
    'SELECT v.description,v.date,(SELECT coalesce(sum(debit),0) FROM fin_entries WHERE voucher_id=v.id) AS amount FROM fin_vouchers v WHERE v.id=?',
    voucherId,
  );
  const kind = v && purchaseReturnKinds.find((k) => v.description.startsWith(financeRecordNames[k] + ' '));
  return v && kind ? { kind, date: v.date, amount: v.amount } : null;
}

/** 手工往来生成的凭证（module_source 'obligation'）的那笔往来：种类、哪种没单号的、日期、金额、来源单号 */
const voucherObligation = rows.fin_obligations
  .pick({ kind: true, date: true, amount_cents: true })
  .extend({ record_kind: z.enum(['opening', 'interest']).nullable(), source_number: z.string().nullable() });
/** 凭证“来源”写成和往来页一样的“手工应收 01-31 1.00”（前端 parties/shared.ts 的 obligationSource） */
function obligationOf(db: DatabaseSync, module: string, moduleId: number | null) {
  if (module !== 'obligation' || moduleId == null) return null;
  const sql = `SELECT o.kind,o.date,o.amount_cents,${recordKind('o', 'ov')} AS record_kind,
    ${sourceNumber('o')} AS source_number FROM fin_obligations o LEFT JOIN fin_vouchers ov ON ov.id=o.voucher_id WHERE o.id=?`;
  return one(db, voucherObligation, sql, moduleId) ?? null;
}

/** 凭证的来源事件：种类、编号、事件类型、状态和单号 */
const sourceEvent = rows.fin_events
  .pick({ id: true, source_kind: true, source_id: true, event_type: true, status: true })
  .extend({ number: z.string().nullable() });
/** 冲销关系里指到的凭证：期间、号；冲掉它的那张还带状态 */
const voucherRef = rows.fin_vouchers.pick({ id: true, period: true, number: true });
const reversingRef = rows.fin_vouchers.pick({ id: true, period: true, number: true, status: true });

/** 凭证详情：凭证和分录，加上来源单据（或来源功能的记录）、它冲的那张、冲掉它的那张 */
export function voucherDetail(db: DatabaseSync, id: number) {
  const record = voucherRecord(db, id);
  const { header } = record;
  // 来源单据：种类、编号和单号（单号取事件快照里的单据号，没有的退成供应商送货单号）
  const eventOf = (eventId: number | null) =>
    eventId == null
      ? null
      : (one(
          db,
          sourceEvent,
          'SELECT id,source_kind,source_id,event_type,status,source_number AS number FROM fin_events WHERE id=?',
          eventId,
        ) ?? null);
  const event = eventOf(header.event_id);
  // 红字凭证冲的那张：界面写“2026-01 第 3 号”并能点开，不露内部编号
  const original =
    header.reversal_of == null
      ? null
      : (one(db, voucherRef, 'SELECT id,period,number FROM fin_vouchers WHERE id=?', header.reversal_of) ?? null);
  // 冲掉这张的红字凭证（没作废的那张）：原凭证上写明“已被 2026-01 第 5 号红字冲销”并能点开
  const reversedBy =
    one(
      db,
      reversingRef,
      "SELECT id,period,number,status FROM fin_vouchers WHERE reversal_of=? AND status<>'void' ORDER BY id DESC LIMIT 1",
      header.id,
    ) ?? null;
  return {
    ...record,
    original,
    reversedBy,
    source:
      event ??
      (header.module_source
        ? {
            module: header.module_source,
            id: header.module_id,
            // 业务单据的红字冲销，module_id 是做这次冲销的那条财务事件：红冲原凭证的是凭证所属的事件，
            // 撤销、更正后只冲余量暂估的是处理的那条（events/event-correction.ts 的 redVoucher）
            event: header.module_source === 'event_reversal' ? eventOf(header.module_id) : null,
            record: moduleRecord(db, header.module_source, header.module_id, header.id),
            obligation: obligationOf(db, header.module_source, header.module_id),
          }
        : null),
  };
}

/** 凭证列表，可按期间、状态筛 */
export function voucherList(db: DatabaseSync, query: unknown) {
  const paging = parsePaging(query);
  const filters = z
    .object({
      period: periodSchema.optional(),
      status: statusSchema.optional(),
    })
    .parse(query);
  const params = [
    filters.period ?? null,
    filters.period ?? null,
    filters.status ?? null,
    filters.status ?? null,
  ];
  const where = 'WHERE (? IS NULL OR period=?) AND (? IS NULL OR status=?)';
  const total = count(db, `SELECT count(*) FROM fin_vouchers ${where}`, ...params);
  const page = clampPage(paging.page ?? 1, paging.pageSize, total);
  return {
    rows: many(
      db,
      voucherHeader,
      `SELECT * FROM fin_vouchers ${where} ORDER BY period DESC,number DESC LIMIT ? OFFSET ?`,
      ...params,
      paging.pageSize,
      (page - 1) * paging.pageSize,
    ),
    page,
    pageSize: paging.pageSize,
    filteredRecords: total,
  };
}

/** 库里的分录转回凭证输入的格式（复制、红冲、校验用） */
export function voucherEntries(entries: VoucherRecord['entries']): FinanceEntry[] {
  return entries.map((entry) => ({
    accountCode: entry.account_code,
    description: entry.description,
    debit: entry.debit,
    credit: entry.credit,
    auxiliary: entry.auxiliary_kind
      ? {
          kind: entry.auxiliary_kind,
          id: String(entry.auxiliary_id),
          name: String(entry.auxiliary_name),
        }
      : null,
    cashFlow: entry.cash_flow,
  }));
}
