import { rows } from '../../schema/rows.js';
/**
 * 结账向导的检查：每一步过没过、哪些卡结账（单据都处理了、凭证都记账了、月末几步跑了且没过时、试算和资产负债平衡、
 * 损益结转了），哪些只提醒（银行流水没对完、启用前单据有变化）。FinanceClosing.check 查完权限调这里。
 */
import { z } from 'zod';
import type { Actor, Store } from '../../../core/server/index.js';
import { count, isConstraintError, many, one } from '../../../core/server/index.js';
import { errorMessage } from '../../../core/shared/index.js';
import { outstandingEventStatuses, type OutstandingEventStatus } from '../../shared/event-statuses.js';
import { closedWithSnapshot, type FinanceReports } from './reports.js';
import { entryNet, jobVoucherNet, sameNet } from '../base/jobs.js';
import { FinanceAssets } from '../expenses/assets.js';
import { FinancePayroll } from '../expenses/payroll.js';
import { FinanceCosting } from '../costing/costing.js';
import { activeCashAllocation } from '../parties/obligation-sql.js';
import { lapsedStatuses, sourceIs, sourceKey, sourceTexts } from '../events/source-scan.js';
import { sourceScanCheck } from '../events/source-scan-check.js';
import { readFinanceSettings } from '../base/settings.js';
import { nextOpenPeriod } from '../base/periods.js';
import { taxPlan } from './closing-tax.js';
import { stockOpeningCheck, stockOpeningOk, type StockOpeningCheck } from '../costing/costing-opening-check.js';

/** 结账前月末要跑完的几步 */
const requiredJobs = ['depreciation', 'payroll', 'costing', 'tax'] as const;
type RequiredJob = (typeof requiredJobs)[number];
/** 这个月各步的执行记录，和它生成的凭证的状态（没有凭证是 null） */
const jobRun = rows.fin_period_jobs
  .pick({ kind: true, voucher_id: true })
  .extend({ status: rows.fin_vouchers.shape.status.nullable() });
type JobRun = z.output<typeof jobRun>;
const event = rows.fin_events.shape;
/** 启用前的单据启用后被冲销或改价：只提醒核对期初往来 */
const openingProblem = z.object({
  id: event.id,
  version: event.version,
  source_kind: event.source_kind,
  source_id: event.source_id,
  number: z.string().nullable(),
  date: event.date,
  problem: z.string(),
});

/** 月末某一步跑过以后数据又变了：哪一步、为什么要重做、当时生成的凭证 */
type StaleJob = { kind: RequiredJob; reason: string; voucherId: number | null };
/**
 * 结账检查的一步，按 key 区分各带什么：数一数的几步带 count；月末各步（jobs）带没跑的 missing 和要重做的 stale；
 * 期初往来（opening）另列要核对的单据；存货期初（stockOpening，只在启用月）带比对状态和各存货科目的两边；
 * 补扫自检（sourceScan，只在对不上时）带对不上的单据；试算、资产负债平衡只有过没过；损益结转（profit）带要不要补结转
 */
type ClosingStep = { ok: boolean; blocking: boolean } & (
  | { key: 'events'; count: number; parts: EventPart[] }
  | { key: 'sourceScan'; count: number; sources: string[] }
  | { key: 'vouchers' | 'bank'; count: number }
  | { key: 'jobs'; missing: RequiredJob[]; stale: StaleJob[] }
  | { key: 'opening'; count: number; items: z.output<typeof openingProblem>[] }
  | ({ key: 'stockOpening' } & StockOpeningCheck)
  | { key: 'trial' | 'balance' }
  | { key: 'profit'; stale: boolean; annualStale: boolean; annualNext: boolean }
);

/** “业务单据”一步的一项：哪种状态（还没同步的是 unsynced）、几张 */
type EventPart = { status: 'unsynced' | OutstandingEventStatus; count: number };
const statusCount = z.object({ status: z.enum(outstandingEventStatuses), n: z.number() });

/** 截至这个月还没处理完的财务事件，按状态数 */
const outstandingEvents = (db: Store['db'], period: string) =>
  many(
    db,
    statusCount,
    `SELECT status,count(*) AS n FROM fin_events e
      WHERE substr(date,1,7)<=? AND status IN (SELECT value FROM json_each(?))
      -- 那个月成本已经算完以后才出来的“待算成本”（比如算完又冲销了完工单）：冲销流水按跨期补登计入
      -- 下一次成本计算，那次会把它标成已处理，这里不拦结账
      AND NOT (status='cost_pending' AND EXISTS(SELECT 1 FROM fin_period_jobs j
        WHERE j.kind='costing' AND j.period=substr(e.date,1,7)))
      AND NOT (status='info_pending' AND source_kind='delivery' AND ${sourceIs('e', 'reversed')}
        AND NOT EXISTS(SELECT 1 FROM fin_obligations o JOIN fin_allocations a ON a.obligation_id=o.id
          JOIN fin_vouchers original ON original.id=a.voucher_id WHERE o.event_id=e.id AND ${activeCashAllocation}))
      GROUP BY status`,
    period,
    JSON.stringify(outstandingEventStatuses),
    lapsedStatuses(db),
  );

/** “业务单据”一步的分项：还没同步的在前，其余按 outstandingEventStatuses 的顺序，没有的不列 */
function eventParts(db: Store['db'], period: string, unsynced: number): EventPart[] {
  const counted = new Map(outstandingEvents(db, period).map((r) => [r.status, r.n]));
  const parts: EventPart[] = [{ status: 'unsynced', count: unsynced }];
  for (const status of outstandingEventStatuses) parts.push({ status, count: counted.get(status) ?? 0 });
  return parts.filter((p) => p.count > 0);
}

/**
 * 启用前的单据启用后被冲销或改价（只提醒核对期初往来）：带上单据现在的单号。启用前的事件快照是空的，单号向窗口按批读；
 * 盘点流水没有单号，单据已被删的也没有（null）。窗口的原文只给已确认、已撤销的单据：这里依赖“确认后的单据只会变成
 * 已撤销或被删”（单据流转的取消只收待核对的），以后单据确认后多了别的状态，这里的单号会变空，要跟着改。
 */
function openingProblems(db: Store['db']) {
  const found = many(
    db,
    openingProblem.omit({ number: true }),
    `SELECT id,version,source_kind,source_id,date,problem FROM fin_events
        WHERE status='before_opening' AND problem IS NOT NULL ORDER BY date,id`,
  );
  const documents = found.filter((e) => e.source_kind !== 'stock').map((e) => ({ kind: e.source_kind, id: e.source_id }));
  const texts = sourceTexts(db, documents);
  return found.map(({ date, problem, ...e }) => ({
    ...e,
    number: e.source_kind === 'stock' ? null : (texts.get(sourceKey({ kind: e.source_kind, id: e.source_id }))?.number ?? null),
    date,
    problem,
  }));
}

/** 某一步跑过以后，按现在的数重算是不是不一样了；不一样返回原因。重算本身报错也算要重做。 */
function staleReason(store: Store, user: Actor, period: string, kind: RequiredJob): string | null {
  try {
    if (kind === 'depreciation') return new FinanceAssets(store).depreciationStale(period);
    if (kind === 'payroll') return new FinancePayroll(store).accrualStale(period);
    if (kind === 'costing') {
      const result = new FinanceCosting(store).stale(user, period);
      return result?.stale ? (result.reason ?? '成本算完以后数据变了。') : null;
    }
    const job = one(store.db, rows.fin_period_jobs, "SELECT * FROM fin_period_jobs WHERE period=? AND kind='tax'", period);
    if (!job) return null;
    const plan = taxPlan(store, user, period);
    return sameNet(entryNet(plan.entries), jobVoucherNet(store, job.voucher_id))
      ? null
      : '税费计提以后，收入、费用、进销项或税率变了。';
  } catch (error) {
    // 数据库约束挡下的写入是程序问题，原样抛出，不当成“要重做”的原因
    if (isConstraintError(error)) throw error;
    return errorMessage(error);
  }
}

/** 跑过以后数据又变了（多见于反结账后改账）：按现在的数重算和当时不一样的，要重做才能结账 */
function staleJobs(store: Store, user: Actor, period: string, runs: JobRun[]): StaleJob[] {
  return requiredJobs.flatMap((kind) => {
    const run = runs.find((r) => r.kind === kind);
    if (!run) return [];
    const reason = staleReason(store, user, period, kind);
    return reason ? [{ kind, reason, voucherId: run.voucher_id }] : [];
  });
}

/**
 * 检查页上算“结转以后要不要补”：算的时候出错（如损益科目开了辅助核算）不在检查页报，
 * 留给结转操作本身把原因报给人，这里当作不用补。
 */
function unlessFailing(compute: () => boolean) {
  try {
    return compute();
  } catch {
    return false;
  }
}

/** 损益结转这一步：结转后又补录了损益要补结转；12 月年度利润结转后又补了损益，年度也要补 */
function profitStep(reports: FinanceReports, user: Actor, period: string, has: (kind: string) => boolean): ClosingStep {
  const profitStale = has('profit_close') && unlessFailing(() => reports.profitClosingEntries(user, period).length > 0);
  const december = period.endsWith('-12');
  const annualStale =
    december &&
    has('annual_close') &&
    !profitStale &&
    unlessFailing(
      () =>
        reports
          .balances(user, period)
          .filter((r) => r.account_code.startsWith('3103'))
          .reduce((n, r) => n + r.ending, 0) !== 0,
    );
  return {
    key: 'profit',
    ok: has('profit_close') && !profitStale && (!december || (has('annual_close') && !annualStale)),
    stale: profitStale,
    annualStale,
    // 12 月分两步：先月末损益，记账后再年度利润；年度结转后又补了损益，年度也要补。
    annualNext: december && has('profit_close') && !profitStale && (!has('annual_close') || annualStale),
    blocking: true,
  };
}

/** 存货期初这一步：启用月成本还没算或两边一致算过，只提醒 */
function stockOpeningStep(store: Store): ClosingStep {
  const check = stockOpeningCheck(store);
  return { key: 'stockOpening', ok: stockOpeningOk(check), blocking: false, ...check };
}

/**
 * 补扫自检这一步，只在对不上时列出：只对照改过的单据漏了改动（程序问题），这次各步已按全量对照算，不卡结账，报给维护人员
 */
function sourceScanStep(sources: string[]): ClosingStep[] {
  return sources.length ? [{ key: 'sourceScan', ok: false, count: sources.length, sources, blocking: false }] : [];
}

/** 结账检查：period 是哪个月，light 为 true 时只看各步跑没跑（工资、资产页面用），不重算看要不要重做 */
export function closingCheck(store: Store, reports: FinanceReports, user: Actor, q: { period: string; light: boolean }) {
  const { db } = store,
    { period } = q;
  const start = readFinanceSettings(db).start_period;
  const next = nextOpenPeriod(db) ?? start ?? null;
  const record = one(db, rows.fin_periods, 'SELECT * FROM fin_periods WHERE period=?', period);
  // 补扫对照全量核对一次（只看各步跑没跑的轻检查不核对）：对不上时下面各步改用全量对照的结果，另列一步报出是哪几张
  const scanMismatches = q.light ? [] : sourceScanCheck(db);
  const readiness = reports.readiness(user, { period });
  // 已结账、有结账快照的月份：后来才补扫、日期在这个月的单据记到最早没结账的月份（bookingDate），在那个月拦，
  // 这个月“业务单据”一步算完成（和 readiness 的 ready 同一个认法）
  const late = closedWithSnapshot(db, period);
  // 截至月底还没同步进财务的来源（readiness 里按 unseenSources 数过），加上已经是事件、还没处理完的
  const parts = late ? [] : eventParts(db, period, readiness.unsynced);
  const outstanding = parts.reduce((n, p) => n + p.count, 0);
  const unposted = count(db, "SELECT count(*) FROM fin_vouchers WHERE period<=? AND status NOT IN ('posted','void')", period);
  const runs = many(
    db,
    jobRun,
    'SELECT j.kind,j.voucher_id,v.status FROM fin_period_jobs j LEFT JOIN fin_vouchers v ON v.id=j.voucher_id WHERE j.period=?',
    period,
  );
  const has = (kind: string) => runs.some((r) => r.kind === kind && (r.voucher_id === null || r.status === 'posted'));
  const stale = record?.status === 'closed' || q.light ? [] : staleJobs(store, user, period, runs);
  const trial = start && period >= start ? reports.get(user, 'trial', { period }) : null;
  // 只是有单据没同步时照常算资产负债表：没同步由“业务单据”一步拦，这一步不跟着报没通过
  const balance = trial && !readiness.count ? reports.currentBalance(user, period) : null;
  const bank = count(db, 'SELECT count(*) FROM fin_bank_rows WHERE substr(date,1,7)<=? AND voucher_id IS NULL', period);
  // 启用前的单据启用后被冲销或改价：不进账，只提醒核对期初往来，不卡结账（见 flagBeforeOpeningChange）
  const opening = openingProblems(db);
  const steps: ClosingStep[] = [
    // 读之前的补扫没成功时这一步也不过（readiness.syncFailed，catch-up.ts）
    { key: 'events', ok: late || (!outstanding && !readiness.syncFailed), count: outstanding, parts, blocking: true },
    ...sourceScanStep(scanMismatches),
    { key: 'vouchers', ok: !unposted, count: unposted, blocking: true },
    {
      key: 'jobs',
      ok: requiredJobs.every(has) && !stale.length,
      missing: requiredJobs.filter((key) => !has(key)),
      stale,
      blocking: true,
    },
    { key: 'bank', ok: !bank, count: bank, blocking: false },
    { key: 'opening', ok: !opening.length, count: opening.length, items: opening, blocking: false },
    // 存货期初和总账对不上：只在启用月提醒（期初已锁定，差额以后一直在），不卡结账
    ...(period === start ? [stockOpeningStep(store)] : []),
    { key: 'trial', ok: trial?.balanced === true, blocking: true },
    { key: 'balance', ok: balance?.balanced === true, blocking: true },
    profitStep(reports, user, period, has),
  ];
  return {
    period,
    next,
    record: record ?? null,
    readiness,
    steps,
    canClose: period === next && steps.every((s) => !s.blocking || s.ok),
  };
}
