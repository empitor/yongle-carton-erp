import { rows } from '../../schema/rows.js';
/**
 * 成本计算对到货的判断：哪些到货不计成本（撤销了又没记过账的）、到货流水按哪条财务事件计价。
 * 只读财务自己的表；“到货单已撤销”由调用方从只读窗口 financeFacts.stock.reversedArrivals 取好传进来。
 * “计过成本的”到货事件：生成过凭证的，或者明确填 0 单价、没有金额的（按 0 成本入库，不出凭证；撤销以后这条事件
 * 被接手、状态变成已替代，接手的那条记着 previous_status='no_amount'）。
 */
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { many, one } from '../../../core/server/index.js';

const arrivalId = z.object({ id: z.string() });

/** 计过成本的到货事件（别名 e）：生成过凭证的、没有金额的、没有金额被撤销或更正接手的 */
const costedEvent = `(e.status IN ('generated','no_amount') OR EXISTS(SELECT 1 FROM fin_events n
  WHERE n.previous_event_id=e.id AND n.previous_status='no_amount'))`;
/** 计价时按什么算：生成过凭证的按快照里的暂估；没有金额的（含被接手的）按 0，状态统一成 no_amount */
const costedStatus = "CASE WHEN e.status='generated' THEN 'generated' ELSE 'no_amount' END AS status";

/** 不计成本的到货单只排除到货入库及其冲回流水。 */
export const excludeArrivalMovements = (ids: readonly string[]) => ({ origins: ['arrival', 'reversal'] as const, ids });
/**
 * 不计成本的到货单编号：已撤销或被更正替代（窗口给的已撤销到货单）、又从没记过账的（没有计过成本的事件，
 * 也不是启用前的）。它们的入库和冲回在哪个月都不算（作为 exclude 交给窗口），期初数量按同一口径扣，所以跨月也对得上。
 * 启用前的到货不能排除：期初是人按当时的结存填的，排除了下个月的期初就和上月月末对不上。
 * reversed 是窗口给的已撤销到货单（financeFacts.stock.reversedArrivals）：成本计算里“到货单已撤销”只认这一份，
 * 同一次计算和 arrivalEvents 用同一份；不看观察记录，算成本不依赖补扫扫完，直接调服务、没补扫过时也和单据一致。
 */
export function unbookedVoidArrivals(db: DatabaseSync, reversed: readonly string[]) {
  return many(
    db,
    arrivalId,
    `SELECT j.value AS id FROM json_each(?) j WHERE NOT EXISTS(SELECT 1 FROM fin_events e WHERE e.source_kind='arrival'
      AND e.source_id=j.value AND (e.status='before_opening' OR ${costedEvent}))`,
    JSON.stringify(reversed),
  ).map((r) => r.id);
}

const arrivalEventRow = rows.fin_events.pick({ id: true, snapshot: true, status: true });
/** 到货流水计价用的财务事件（已生成凭证的那条记过账的暂估在它的快照里） */
export type ArrivalEvent = z.output<typeof arrivalEventRow>;
/**
 * 到货单最新那条计过成本的财务事件（同 costedEvent），没有是 undefined。撤销或更正冲回到货按它冲减入库：
 * 生成过凭证的按快照里记过账的暂估，没有金额的按 0。
 */
export function costedArrivalEvent(db: DatabaseSync, arrivalId: string) {
  return one(
    db,
    arrivalEventRow,
    `SELECT e.id,e.snapshot,${costedStatus} FROM fin_events e WHERE e.source_kind='arrival' AND e.source_id=? AND ${costedEvent}
      ORDER BY e.id DESC LIMIT 1`,
    arrivalId,
  );
}

/** 到货单最新那条已生成凭证的财务事件（记过账的暂估在它的快照里），没记过账是 undefined */
export function bookedArrivalEvent(db: DatabaseSync, arrivalId: string) {
  return one(
    db,
    arrivalEventRow,
    "SELECT id,snapshot,status FROM fin_events WHERE source_kind='arrival' AND source_id=? AND status='generated' ORDER BY id DESC LIMIT 1",
    arrivalId,
  );
}

const arrivalEventOf = arrivalEventRow.extend({ arrival: z.string() });
/**
 * 到货流水按哪条财务事件计价（到货单编号 → 事件），一批两句查完：单据有效时是观察到的那条（还没生成凭证的由成本计算拦下）；
 * 已撤销或被更正替代的（reversed，和 unbookedVoidArrivals 同一份），撤销后观察记录换成了新事件，按计过成本的那条
 * （同 costedArrivalEvent）。还没同步过的不在结果里。
 */
export function arrivalEvents(db: DatabaseSync, arrivalIds: readonly string[], reversed: readonly string[]) {
  const observed = many(
    db,
    arrivalEventOf,
    `SELECT x.source_id AS arrival,e.id,e.snapshot,e.status FROM json_each(?) j
      JOIN fin_source_observations x ON x.source_kind='arrival' AND x.source_id=j.value JOIN fin_events e ON e.id=x.event_id`,
    JSON.stringify([...new Set(arrivalIds)]),
  );
  const undone = new Set(reversed);
  const booked = new Map(
    many(
      db,
      arrivalEventOf,
      `SELECT j.value AS arrival,e.id,e.snapshot,${costedStatus} FROM json_each(?) j JOIN fin_events e ON e.id=(
        SELECT max(e.id) FROM fin_events e WHERE e.source_kind='arrival' AND e.source_id=j.value AND ${costedEvent})`,
      JSON.stringify(observed.filter((o) => undone.has(o.arrival)).map((o) => o.arrival)),
    ).map(({ arrival, ...event }) => [arrival, event]),
  );
  const events = new Map<string, ArrivalEvent | undefined>();
  for (const { arrival, ...event } of observed) events.set(arrival, undone.has(arrival) ? booked.get(arrival) : event);
  return events;
}
