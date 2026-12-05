import { rows } from '../../schema/rows.js';
import { z } from 'zod';
import { voucherSchema } from '../../shared/index.js';
import type { Actor } from '../../../core/server/index.js';
import type { Store } from '../../../core/server/index.js';
import { exists, one } from '../../../core/server/index.js';
import { centsText } from '../../../core/shared/index.js';
import { financeFacts } from '../../../finance-facts/server/index.js';
import { financeAudit, financeError } from '../base/core.js';
import type { FinanceEvent } from './event-shared.js';
import { expectRow, expectSum, sumRow } from '../base/finance-rows.js';
import { FinanceLedger } from '../ledger/ledger.js';
import { allocationSum } from '../parties/obligation-sql.js';
import { rescaleInstallments } from '../parties/terms.js';
import { releaseNoteSettlements } from '../cash/note-settlements.js';
import { row } from '../base/query.js';
import { periodOf } from '../base/days.js';
import { bookingDate } from '../base/periods.js';
import { redReleasedByObligation } from '../cash/red-invoices.js';
import { isReversed } from '../base/reversal-pairs.js';
import type { FinanceSourceDocument } from './source-snapshot.js';
import type { VoucherRecord } from '../ledger/voucher-read.js';

type Obligation = z.output<typeof rows.fin_obligations>;
type Header = VoucherRecord['header'];
/** 红字冲销并重做时人填的：红冲日期、原因，和事件的版本（拼请求号用） */
type CorrectionInput = { date: string; reason: string; version: number };

/** 凭证摘要最多几个码元（凭证录入的上限）；没有上限时不截 */
const SUMMARY_MAX = voucherSchema.shape.description.maxLength;
const eventNumber = z.object({ n: z.string().nullable() });

/** 红字冲销的默认日期：撤销（更正）那天所在月份已结账的，记到最早没结账月份的 1 号（movedTo）；没有那天是 null */
export const correctionDate = (reversedOn: string | undefined, movedTo: (date: string) => string | null) =>
  reversedOn === undefined ? null : (movedTo(reversedOn) ?? reversedOn);

/**
 * “有差异”的到货这张单据记过账没有（SQL 一列，e 是事件；有已生成凭证的事件就算，记过账以后再改的那条也是 1）：
 * 1 的红字冲销只冲它自己的往来；0 的是更正带出来、还没记过账的替代单（或没入过账的原单），冲的是它更正的原单那笔往来。
 * 送货、单据已删的到货是 NULL：不核撤销日，照旧往原单找。
 */
export const replacementBooked = (e: string) =>
  `CASE WHEN ${e}.source_kind='arrival' AND ${e}.status='difference' THEN EXISTS(SELECT 1 FROM fin_events g
        WHERE g.source_kind='arrival' AND g.source_id=${e}.source_id AND g.status='generated') END`;

/** 算撤销日、找原往来要的事件几列：编号、单据编号，和 replacementBooked 那一列 */
const reversalCandidate = rows.fin_events
  .pick({ id: true, source_id: true })
  .extend({ replacement_booked: z.number().nullable() });
type ReversalCandidate = z.output<typeof reversalCandidate>;

/**
 * 这几条“有差异”的到货红字冲销该按哪天算（事件编号 → 日期）：按实际要冲的那笔往来所属单据冲回库存的流水日期。
 * 记过账的冲自己的，取它自己那天；还没记过账的替代单冲原单的，取原单那天（不是替代单的不往前找，取自己那天）。
 * 没有的不在结果里。
 */
export function reversalDates(db: Store['db'], events: readonly ReversalCandidate[]) {
  const out = new Map<number, string>();
  const arrivals = events.filter((r) => r.replacement_booked !== null);
  if (!arrivals.length) return out;
  const found = financeFacts.stock.arrivalReversalDates(db, arrivals.map((r) => r.source_id));
  for (const r of arrivals) {
    const dates = found.get(r.source_id);
    const day = r.replacement_booked ? dates?.own : (dates?.replaced ?? dates?.own);
    if (day) out.set(r.id, day);
  }
  return out;
}

/**
 * 撤销、更正过的到货，红字冲销日期要在要冲的那笔往来所属单据撤销（更正）那个月，那个月已结账的在最早没结账的月份
 * （和列表的默认日期同一个算法）：成本在撤销那个月就按还挂着的暂估冲回库存，红冲记到别的月份，那个月成本表就和 1403
 * 差这么多。查不到撤销那天的不管。窗口里那一格叫“更正日期”。
 */
function assertCorrectionMonth(db: Store['db'], candidate: ReversalCandidate, date: string) {
  const expected = correctionDate(reversalDates(db, [candidate]).get(candidate.id), (d) => bookingDate(db, d));
  if (expected && periodOf(expected) !== periodOf(date))
    financeError(
      '更正日期要在 ' + periodOf(expected) + ' 内（到货撤销、更正那个月，已结账的记到最早没结账的月份），默认 ' +
        expected + '。',
      409,
    );
}

/**
 * 红字冲销的摘要：“红字冲销 送货单 SH-…：原因”。写进红字凭证和冲销往来，
 * 别处（对账单）只用前半句，不把内部原因发给对方。凭证摘要有字数上限，超出的截掉原因的尾巴。
 */
function reversalSummary(db: Store['db'], original: Obligation, reason: string) {
  const number = original.event_id
    ? one(db, eventNumber, 'SELECT source_number AS n FROM fin_events WHERE id=?', original.event_id)?.n
    : null;
  const head =
    '红字冲销 ' +
    (number == null
      ? '手工记的' + (original.kind === 'receivable' ? '应收' : '应付')
      : (original.kind === 'receivable' ? '送货单 ' : '到货单 ') + number);
  // 按整个字截，又不超过凭证摘要的码元上限：原因里有表情这类占两个码元的字时，直接 slice 会截出半个字
  let text = '';
  for (const char of head + '：' + reason) {
    if (SUMMARY_MAX !== null && text.length + char.length > SUMMARY_MAX) break;
    text += char;
  }
  return text;
}

/**
 * 往不往前找原单的往来：own 只找自己的（到货记过账的）；unhandled 原单自己那条还没处理才找（到货没记过账的替代单）；
 * always 照旧都找（送货、单据已删的）。
 */
type LookBack = 'own' | 'unhandled' | 'always';

/** 这张单据还有没处理的“有差异”“单据已删”事件 */
const unhandledEvent = (db: Store['db'], kind: string, sourceId: string) =>
  exists(
    db,
    "SELECT 1 FROM fin_events WHERE source_kind=? AND source_id=? AND status IN ('difference','source_deleted')",
    kind,
    sourceId,
  );

/**
 * 到货原单被更正替代，替代单那条已经处理过：那条处理时替代单还没记过账、原单自己这条也还没处理，已经往前找到
 * 原单的往来冲过了（没到票的余量暂估或整笔），原单这条没东西可冲，也不再查核销（之后付的是到过票的钱）。
 * 替代单没入账就删了的不算（事件直接记“已更正”，没冲过原单的往来）。
 */
function replacementHandled(db: Store['db'], kind: string, doc: FinanceSourceDocument | undefined) {
  if (doc?.replacedBy == null) return false;
  return exists(
    db,
    `SELECT 1 FROM fin_events e WHERE e.source_kind=? AND e.source_id=?
      AND e.status NOT IN ('difference','source_deleted','superseded')
      AND NOT EXISTS(SELECT 1 FROM fin_source_observations x
        WHERE x.source_kind=e.source_kind AND x.source_id=e.source_id AND x.status='deleted')`,
    kind,
    String(doc.replacedBy).replace(/^flow-/, ''),
  );
}

/**
 * 这张单据（和它更正的原单）名下原来那笔往来：不是红冲记录、没被替代、还没红冲过，金额可以是 0
 * （整张红票冲完后应付是 0，但还挂着付款核销和重开额度，不能当作没有原往来）。
 * 两张单据的往来一起找，取最新的：替代单自己入过账以后又被撤销、再被更正或改了内容，
 * 要冲的是它自己的那笔；只找原单会冲不到，重做时又多挂一笔。到货的原单到过票的往来冲完余量后还留着等红票、
 * 可以付款，所以记过账的只找自己的，没记过账的替代单只在原单自己那条还没处理时往前找（见 LookBack）。
 */
function originalObligation(store: Store, event: FinanceEvent, doc: FinanceSourceDocument | undefined, lookBack: LookBack) {
  const previousRef = lookBack === 'own' ? null : (doc?.correctionOfReceiptId ?? doc?.correctionOf);
  const previous = previousRef == null ? null : String(previousRef).replace(/^flow-/, '');
  const looked =
    previous !== null && (lookBack === 'always' || unhandledEvent(store.db, event.source_kind, previous));
  const previousId = looked ? previous : event.source_id;
  return one(
    store.db,
    rows.fin_obligations,
    `SELECT o.* FROM fin_obligations o JOIN fin_events e ON e.id=o.event_id
    LEFT JOIN fin_vouchers v ON v.id=o.voucher_id WHERE e.source_kind=? AND e.source_id IN (SELECT value FROM json_each(?))
    AND o.reversal_of IS NULL AND o.tax_status<>'superseded' AND (o.voucher_id IS NULL OR v.status<>'void')
    AND NOT ${isReversed('o')}
    ORDER BY o.id DESC LIMIT 1`,
    event.source_kind,
    JSON.stringify([...new Set([event.source_id, previousId])]),
  );
}

/**
 * 原往来到过多少票：发票是不是已被红票冲平（fullyRed），和到过票、还没被红票冲掉的价税（invoicedNet）。
 * 只看已确认的蓝票，待确认和作废的关联不算；红票冲掉的额度扣掉。
 */
function invoicedOf(db: Store['db'], key: number) {
  const invoiced = expectSum(one(
    db, sumRow,
    `SELECT coalesce(sum(l.amount_cents),0) AS n FROM fin_invoice_links l
        JOIN fin_invoices i ON i.id=l.invoice_id
        WHERE l.obligation_id=? AND i.gross>0 AND i.status NOT IN ('draft','void')`,
    key,
  ));
  const invoicedNet = invoiced - (redReleasedByObligation(db, [key]).get(key) || 0);
  return { fullyRed: invoiced > 0 && invoicedNet <= 0, invoicedNet };
}
type Invoiced = ReturnType<typeof invoicedOf>;

/**
 * 原往来上还挂着收付款核销的、开过发票还没红冲的，要人先处理，这里拦下；只有撤销、更正过的到货（keepInvoiced）
 * 到过票的不拦，留在原应付上等红票。返回发票是不是已被红票冲平（fullyRed），和到过票、还没被红票冲掉的价税
 * （waiting，只有 keepInvoiced 的可能大于 0）。
 */
function assertSettlementsCleared(store: Store, original: Obligation, keepInvoiced: boolean, { fullyRed, invoicedNet }: Invoiced) {
  const db = store.db,
    key = original.id;
  const allocated = expectSum(one(db, sumRow, 'SELECT ' + allocationSum('a.obligation_id=?') + ' AS n', key));
  if (allocated && (fullyRed || original.amount_cents <= 0))
    financeError('原往来已全额红冲且仍有付款核销，请先转抵、退款或撤销核销后再更正。', 409);
  if (
    allocated ||
    exists(
      db,
      `SELECT 1 FROM fin_allocations a JOIN fin_vouchers v ON v.id=a.voucher_id
      WHERE a.obligation_id=? AND v.status NOT IN ('posted','void')`,
      key,
    )
  )
    financeError('请先撤销并记账该往来单的核销。', 409);
  if (invoicedNet > 0 && !keepInvoiced) financeError('请先处理已关联发票：开红票冲掉后再更正。', 409);
  return { fullyRed, waiting: Math.max(invoicedNet, 0) };
}

/** 冲掉原往来要用到的：账号、事件、原往来、人填的日期原因，和凭证服务 */
type Undo = {
  store: Store;
  user: Actor;
  event: FinanceEvent;
  original: Obligation;
  input: CorrectionInput;
  ledger: FinanceLedger;
};

const reversingVoucher = rows.fin_vouchers.pick({ id: true });
/** 这张凭证有没有冲掉它的（没作废的）红字凭证 */
const reversalOf = (store: Store, voucherId: number) =>
  one(store.db, reversingVoucher, "SELECT id FROM fin_vouchers WHERE reversal_of=? AND status<>'void'", voucherId);

/** 原往来直接标成已替代（没有凭证可冲，或凭证已经冲平） */
function supersede({ store, user, original }: Undo) {
  store.db.prepare("UPDATE fin_obligations SET tax_status='superseded',version=version+1 WHERE id=?").run(original.id);
  financeAudit(store, user, {
    action: 'supersede',
    entity: 'fin_obligations',
    id: original.id,
    before: original,
    after: row(store.db, 'fin_obligations', original.id),
  });
}

/** 凭证的版本和这次红字冲销的请求号 */
type VoucherRef = { version: number; requestId: string };

/** 按人填的日期、原因红冲一张已记账的凭证（原往来的凭证，或到票留下的余量暂估凭证），返回红字凭证和摘要 */
function redVoucher(undo: Undo, target: Header, ref: VoucherRef) {
  const { store, user, original, input, ledger } = undo;
  const summary = reversalSummary(store.db, original, input.reason);
  const red = ledger.reverse(user, target.id, { ...ref, date: input.date, description: summary }, { linked: true });
  // 冲的是退货、部分到票后另出的余量暂估凭证时，红字凭证记在处理它的这条事件名下，不挂到退货单、发票上：
  // 退货冲了多少按挂在退货单上的凭证算（return-estimates.ts 的 returnBooked、returnCosts），挂上去就算错了；
  // 这条路不记冲销往来，业务单据列表靠它认出处理的那条是“红字冲销”（event-views.ts 的 reversal_state）
  if (target.id !== original.voucher_id)
    store.db
      .prepare("UPDATE fin_vouchers SET module_source='event_reversal',module_id=? WHERE id=?")
      .run(undo.event.id, red.header.id);
  return { red, summary };
}

/** 红冲已记账的原凭证（或到票留下的余量暂估凭证），记一笔冲销往来 */
function reverseVoucher(undo: Undo, target: Header, amount: number, ref: VoucherRef) {
  const { store, user, event, original, input } = undo;
  const { red, summary } = redVoucher(undo, target, ref);
  const reversal = Number(
    store.db
      .prepare(
        `INSERT INTO fin_obligations(kind,party_id,party_name,date,due_date,amount_cents,description,event_id,voucher_id,reversal_of)
        VALUES(?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        original.kind,
        original.party_id,
        original.party_name,
        input.date,
        input.date,
        -amount,
        summary,
        event.id,
        red.header.id,
        original.id,
      ).lastInsertRowid,
  );
  financeAudit(store, user, {
    action: 'reverse',
    entity: 'fin_obligations',
    id: reversal,
    before: null,
    after: row(store.db, 'fin_obligations', reversal),
  });
}

/**
 * 按原往来的凭证情况冲掉它：已记账的红冲原凭证；没记账的作废；发票凭证已被红票冲平的只冲到票留下的余量暂估，
 * 没有余量就直接替代原往来（额度也随之作废、不能再关联新票）。返回写进说明的“处理了什么”。
 */
function undoOriginal(undo: Undo, fullyRed: boolean) {
  const { store, user, event, original, input, ledger } = undo;
  const voucher = original.voucher_id ? ledger.get(user, original.voucher_id).header : null;
  // 发票凭证已被红票冲平（整张红冲会直接红冲原凭证，部分红冲各有凭证），不能再冲一次
  const offset = !!voucher && (!!reversalOf(store, voucher.id) || (fullyRed && voucher.module_source === 'invoice'));
  const remainder =
    offset && Number(original.estimate_remaining) > 0 && original.estimate_voucher_id
      ? ledger.get(user, original.estimate_voucher_id).header
      : null;
  const target = offset ? remainder : voucher;
  const amount = offset ? Number(original.estimate_remaining) : original.amount_cents;
  const handled = target ? '原凭证已冲销过' : offset ? '原凭证已被红票冲平，原往来已作废' : '原往来没有凭证，已作废';
  if (!target || (offset && reversalOf(store, target.id))) {
    supersede(undo);
    return handled;
  }
  const ref = { version: target.version, requestId: 'event-correct:' + event.id + ':' + input.version };
  if (target.status === 'posted' && !reversalOf(store, target.id)) {
    reverseVoucher(undo, target, amount, ref);
    return '已红字冲销原凭证';
  }
  if (target.status === 'posted') return handled;
  ledger.transition(user, target.id, 'void', ref, { linked: true });
  if (offset) supersede(undo);
  return '已作废没记账的原凭证';
}

/**
 * 到货到过票、红票还没冲平（waiting 是到过票的价税）：原往来和发票凭证不动，只冲没到票的余量暂估，已记账的按人填的日期红冲
 * （挂原到货事件），没记账的作废；原应付减去余量，只留到过票的等供应商红票。不记冲销往来：记了这笔往来就算冲平了，
 * 往来余额、核销、账龄会把还欠的发票款一起藏掉，和应付总账对不上。更正带出的两条“有差异”：替代单那条先处理的，
 * 冲的就是这笔原应付，原单那条后处理时只写“已由替代单那条处理”（replacementHandled）；原单那条先处理的，
 * 替代单那条不再往前找。
 * 返回写进说明的“处理了什么”。
 */
function releaseRemainder(undo: Undo, waiting: number) {
  const { store, user, event, original, input, ledger } = undo;
  const remainder = original.estimate_remaining ?? 0;
  const kept = '到过票的 ' + centsText(waiting) + ' 元留在原应付上等供应商红票';
  if (!remainder || !original.estimate_voucher_id) return '没到票的余量暂估是 0，不出凭证；' + kept;
  const voucher = ledger.get(user, original.estimate_voucher_id).header;
  const ref = { version: voucher.version, requestId: 'event-correct:' + event.id + ':' + input.version };
  if (voucher.status === 'posted' && !reversalOf(store, voucher.id)) redVoucher(undo, voucher, ref);
  else if (voucher.status !== 'posted' && voucher.status !== 'void')
    ledger.transition(user, voucher.id, 'void', ref, { linked: true });
  const amount = original.amount_cents - remainder;
  store.db
    .prepare(
      'UPDATE fin_obligations SET amount_cents=?,estimate_remaining=0,estimate_voucher_id=NULL,version=version+1 WHERE id=?',
    )
    .run(amount, original.id);
  rescaleInstallments(store.db, original.id, amount);
  financeAudit(store, user, {
    action: 'reverse_remainder',
    entity: 'fin_obligations',
    id: original.id,
    before: original,
    after: row(store.db, 'fin_obligations', original.id),
  });
  return '已冲没到票的余量暂估 ' + centsText(remainder) + ' 元；' + kept;
}

/**
 * 送货、到货“红字冲销并重做”的前一半：找到这张单据（和它更正的原单）名下原来那笔往来，按情况红冲原凭证、
 * 作废没记账的原凭证或直接作废往来；撤销、更正过的到货到过票、红票还没冲平的只冲余量暂估。收付款核销、
 * 送货和单据已删的到货开过发票的要人先处理；撤销、更正过的到货红冲日期要在要冲的那笔往来所属单据撤销那个月。
 * 返回写进说明的“处理了什么”。
 */
export function reverseOriginalObligation(
  store: Store,
  user: Actor,
  event: FinanceEvent,
  doc: FinanceSourceDocument | undefined,
  input: CorrectionInput,
) {
  const candidate = expectRow(
    one(
      store.db,
      reversalCandidate,
      `SELECT id,source_id,${replacementBooked('e')} AS replacement_booked FROM fin_events e WHERE id=?`,
      event.id,
    ),
    '财务事件 ' + event.id,
  );
  assertCorrectionMonth(store.db, candidate, input.date);
  const booked = candidate.replacement_booked;
  const original = originalObligation(store, event, doc, booked === null ? 'always' : booked ? 'own' : 'unhandled');
  const ledger = new FinanceLedger(store);
  ledger.openPeriod(user, input.date);
  if (!original) return '原单没有要冲销的往来';
  // 替代单那条已经处理过（冲过原单的往来）：原单记过账的“有差异”、原单后来变“单据已删”的都没东西可冲
  const settledBefore = booked === 1 || (event.source_kind === 'arrival' && event.status === 'source_deleted');
  if (settledBefore && replacementHandled(store.db, event.source_kind, doc)) return '已由替代单那条处理';
  const keepInvoiced = original.kind === 'payable' && event.status === 'difference';
  const invoiced = invoicedOf(store.db, original.id);
  const undo = { store, user, event, original, input, ledger };
  // 到过票的留着等红票、没到票的余量暂估已经是 0（比如替代单那条冲过、替代单后来又被删）：这次什么都不冲，
  // 原应付、付款和票据核销都不动，也就不用先撤销核销
  if (keepInvoiced && invoiced.invoicedNet > 0 && !original.estimate_remaining)
    return releaseRemainder(undo, invoiced.invoicedNet);
  // 票据冲过这笔往来的，先把票据的钱转回预收（预付），不拦更正；收付款核销仍要人先撤销
  const notes = releaseNoteSettlements(store, user, original.id, input.date, input.reason);
  const { fullyRed, waiting } = assertSettlementsCleared(store, original, keepInvoiced, invoiced);
  if (waiting <= 0) return undoOriginal(undo, fullyRed);
  // 原应付还留着到过票的钱，票据付的却已转回预付：说一句，免得以为票据还核销在上面
  const handled = releaseRemainder(undo, waiting);
  return notes ? handled + '；票据核销已转回预付，到票据详情里“核销到欠款”重新核销' : handled;
}
