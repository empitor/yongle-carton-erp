// 出卡片前在回滚点里按确认后同一个执行函数试一遍，记下这一步动了哪些业务记录、库存净变了多少（card-summary.ts 用）。
// 不按命令一个个写特例：在业务表上临时挂触发器，凡是新加、改写、删掉的行都记下来，试完连触发器一起回滚。
// 子表的行（订单明细、采购明细、订货单里的采购单、唛头、归档标记）算到它所属的那条记录上；库存流水按库存品算净变化，
// 新加、原地改写、删掉的流水都算进去（数据管理改已出库的单据会改写或删掉原来的流水）。
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import { AppError, rehearse, registries, type Store } from '../../../core/server/index.js';
import { type ToolContext } from './context.js';
import { isRecord } from '../../../core/shared/index.js';
import { flowEntityPrefix } from '../../../operations/shared/index.js';

/** 一条被动到的业务记录：module 和卡片、修改历史用的模块名一致（单据用 kind） */
export type Touched = { module: string; id: number };
/** 触发器交来的一行（列名 → 值） */
type Row = Record<string, unknown>;
/** 触发器每次交来的：哪张表、改前、改后（json_object 拼的 JSON 文字；新加的没有改前、删掉的没有改后） */
type LogRow = { tbl: SQLOutputValue; old: SQLOutputValue; new: SQLOutputValue };
/** 每个库连接上一份记录：触发器调 card_log() 把改动交给这里（不建临时表，试完触发器跟着回滚） */
const logs = new WeakMap<DatabaseSync, { rows: LogRow[] }>();
function installLog(store: Store) {
  const db = store.db;
  let log = logs.get(db);
  if (!log) {
    const holder: { rows: LogRow[] } = { rows: [] };
    db.function('card_log', (tbl, old, next) => {
      holder.rows.push({ tbl, old, new: next });
      return null;
    });
    logs.set(db, holder);
    log = holder;
  }
  log.rows = [];
  registries.rehearsalTables.install(db);
  return log;
}

export const PROMISE_REFUSED = '这条命令要等执行结果，不能先在回滚点里试一遍出卡片；要登记成流程类卡片（chat/workflow-cards.ts）。';

/** 触发器交来的一侧：json_object 拼的一行；没有（新加的改前、删掉的改后）是 null */
const sideOf = (v: SQLOutputValue): Row | null => {
  if (!v) return null;
  const parsed: unknown = JSON.parse(String(v));
  return isRecord(parsed) ? parsed : null;
};
function observation(table: string, value: SQLOutputValue) {
  const row = sideOf(value);
  return row && registries.rehearsalTables.project(table, row);
}
const isThenable = (v: unknown) => !!v && (typeof v === 'object' || typeof v === 'function') && 'then' in v && typeof v.then === 'function';
/**
 * 试执行里拿到的是要等的结果（Promise）：拒绝。回滚之后它接着写的会真的落库、没人确认过，这类命令要登记成流程类卡片。
 * 试执行的函数自己返回的结果在这里查；包在里面调的执行函数（出卡片时的 ctx.tools.commit）由调用方拿它的返回值来查。
 */
export function refuseAsync(result: unknown) {
  if (isThenable(result)) throw new AppError(PROMISE_REFUSED, 500);
}

/** 把触发器记下的改动归到记录上（去重，按先后），库存流水按库存品算净变化 */
function collect(rows: LogRow[]) {
  const touched = new Map<string, Touched>(),
    stock = new Map<number, number>();
  for (const r of rows) {
    const table = String(r.tbl), before = observation(table, r.old), after = observation(table, r.new);
    for (const [side, sign] of [[after, 1], [before, -1]] as const) {
      if (side?.kind !== 'quantity') continue;
      const item = Number(side.id);
      stock.set(item, (stock.get(item) ?? 0) + sign * Number(side.units));
    }
    for (const side of [before, after]) {
      if (!side || side.kind === 'quantity' || !Number.isSafeInteger(Number(side.id))) continue;
      const module = side.kind === 'archive' && side.module.startsWith(flowEntityPrefix)
        ? side.module.slice(flowEntityPrefix.length) : side.module;
      touched.set(module + ':' + String(side.id), { module, id: Number(side.id) });
    }
  }
  return { touched: [...touched.values()], stock: [...stock].filter(([, delta]) => delta).map(([item, delta]) => ({ item, delta })) };
}

/**
 * 在回滚点里跑 job，返回它的结果、动到的记录（去重，按先后）和每个库存品的净变化（千分之一的单位，和余额同一个口径）。
 * read：试执行完、回滚之前读每条动到的记录改后的样子（删掉了就是 undefined）。
 */
export function rehearseChanges<T, R>(ctx: ToolContext, job: () => T, read: (t: Touched) => R) {
  return rehearse(ctx.store.db, () => {
    // 要等的函数（返回 Promise）不能试：回滚之后它接着写的会真的落库、没人确认过。这类命令要登记成流程类卡片
    if (job.constructor.name === 'AsyncFunction') throw new AppError(PROMISE_REFUSED, 500);
    const log = installLog(ctx.store);
    const result = job();
    refuseAsync(result);
    const { touched, stock } = collect(log.rows);
    const changes = touched.map((t) => ({ ...t, after: read(t) }));
    return { result, changes, stock };
  });
}
