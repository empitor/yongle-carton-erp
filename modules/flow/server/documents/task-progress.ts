import { rows } from '../../schema/rows.js';
import { many, type Store } from '../../../core/server/index.js';
import { quantityText, quantityUnits } from '../../../core/shared/index.js';
import { confirmedProduction } from './read.js';

/*
 * 生产任务的完工进度缓存（flow_task_progress，建表说明在 modules/flow/schema/tables.ts）只在这个文件写（另有 deletion.ts 初始化时清空）。
 * 缓存的定义只有一份：currentTaskProgress 按单据现算（计划数取任务内容的 quantity，已入库合格数按 read.ts 的 confirmedProduction
 * 合计，和任务视图同一个口径）。写单据时 document-store.ts 在同一事务里调 refreshTaskProgress 重算受影响的几张任务；
 * 删除引擎删改单据后由 rules/order-progress.ts 的删后重算整表重算（rebuildTaskProgress）；体检逐张比对（taskProgressMismatches）。
 */

const taskRow = rows.flow_documents.pick({ id: true, number: true }).extend({ quantity: quantityText });
const cachedRow = rows.flow_task_progress;

/** 一张生产任务的完工进度：计划数、已入库合格数，千分整数 */
export type TaskProgress = { planned: number; completed: number };

/**
 * 按单据现算的完工进度，按任务编号（带单号，体检报的时候用）。taskIds 给了只算这几张（不是生产任务的不在结果里），
 * 完工单按 flow_refs.task_id 找；writing 是正在写的那张完工单，关联行还没跟着内容重写，另按编号带上、按现在的内容归到任务。
 */
export function currentTaskProgress(store: Store, taskIds?: readonly number[], writing?: number) {
  const progress = new Map<number, TaskProgress & { number: string }>();
  if (taskIds && !taskIds.length) return progress;
  const tasks = many(
    store.db,
    taskRow,
    "SELECT id,number,json_extract(document,'$.quantity') AS quantity FROM flow_documents WHERE kind='task'" +
      (taskIds ? ' AND id IN (SELECT value FROM json_each(?))' : ''),
    ...(taskIds ? [JSON.stringify(taskIds)] : []),
  );
  const done = confirmedProduction(store, taskIds, writing);
  for (const t of tasks)
    progress.set(t.id, {
      number: t.number,
      planned: quantityUnits(t.quantity),
      completed: (done.get(t.id) ?? []).reduce((sum, p) => sum + p.good, 0),
    });
  return progress;
}

const upsertSql =
  'INSERT INTO flow_task_progress(task_id,planned_units,completed_units) VALUES(?,?,?) ' +
  'ON CONFLICT(task_id) DO UPDATE SET planned_units=excluded.planned_units,completed_units=excluded.completed_units';

/**
 * 写完一张单据以后（和写单据同一事务）重算这几张任务的缓存：写的是生产任务就是它自己，写的是完工单就是它写之前、写之后挂的任务，
 * writing 给这张完工单的编号。空的、重复的编号跳过；不是生产任务（或已经不在了）的删掉那一行。
 */
export function refreshTaskProgress(store: Store, taskIds: readonly (number | null | undefined)[], writing?: number) {
  const ids = [...new Set(taskIds.filter((id): id is number => typeof id === 'number'))];
  if (!ids.length) return;
  const current = currentTaskProgress(store, ids, writing),
    upsert = store.db.prepare(upsertSql),
    drop = store.db.prepare('DELETE FROM flow_task_progress WHERE task_id=?');
  for (const id of ids) {
    const p = current.get(id);
    if (p) upsert.run(id, p.planned, p.completed);
    else drop.run(id);
  }
}

/** 整表重算（删除引擎删改单据以后，和删除同一事务）：按单据现算全部生产任务，换掉整张缓存 */
export function rebuildTaskProgress(store: Store) {
  const current = currentTaskProgress(store);
  store.db.exec('DELETE FROM flow_task_progress');
  const insert = store.db.prepare('INSERT INTO flow_task_progress(task_id,planned_units,completed_units) VALUES(?,?,?)');
  for (const [id, p] of current) insert.run(id, p.planned, p.completed);
}

/** 缓存和现算对不上的生产任务：缺行、多行（单号读不到记 undefined）、计划数或已入库合格数不一样；cached、current 缺的是 null */
export function taskProgressMismatches(store: Store) {
  const current = currentTaskProgress(store);
  const cached = new Map(
    many(store.db, cachedRow, 'SELECT task_id,planned_units,completed_units FROM flow_task_progress ORDER BY task_id').map((r) => [
      r.task_id,
      { planned: r.planned_units, completed: r.completed_units },
    ]),
  );
  const same = (a: TaskProgress | undefined, b: TaskProgress | undefined) => !!a && !!b && a.planned === b.planned && a.completed === b.completed;
  return [...new Set([...current.keys(), ...cached.keys()])]
    .sort((a, b) => a - b)
    .filter((id) => !same(current.get(id), cached.get(id)))
    .map((id) => ({ taskId: id, number: current.get(id)?.number, cached: cached.get(id) ?? null, current: current.get(id) ?? null }));
}
