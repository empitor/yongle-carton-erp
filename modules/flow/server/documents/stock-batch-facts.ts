import { rows } from '../../schema/rows.js';
import { flowStatus } from '../../shared/index.js';
import { many, type Store } from '../../../core/server/index.js';
import type { operationsRegistry } from '../../../operations/server/index.js';
import { storedContent } from './read.js';

type ProductionFacts = Parameters<typeof operationsRegistry.registerFlow>[0]['productionFacts'];
type ProductionFact = ReturnType<ProductionFacts> extends ReadonlyMap<string, infer Fact> ? Fact : never;

/** 只读这些完工单所挂的生产任务，一次查齐。 */
function productionTasks(store: Store, taskIds: readonly number[]) {
  if (!taskIds.length) return new Map<number, NonNullable<ProductionFact['task']>>();
  return new Map(many(
    store.db,
    rows.flow_documents.pick({ id: true, number: true, document: true }),
    "SELECT id,number,document FROM flow_documents WHERE kind='task' AND id IN (SELECT value FROM json_each(?))",
    JSON.stringify(taskIds),
  ).map((task) => [task.id, { number: task.number, orderIds: storedContent('task', task).orderIds }]));
}

/** 已确认的完工参与成品批次，已撤销的完工供采购库存识别重登顶替。 */
export const productionFacts: ProductionFacts = (store, ids) => {
  const facts = new Map<string, ProductionFact>();
  if (!ids.length) return facts;
  const documents = many(
    store.db,
    rows.flow_documents.pick({ id: true, number: true, status: true, version: true, document: true }),
    "SELECT id,number,status,version,document FROM flow_documents WHERE kind='production' AND status IN (?,?) AND id IN (SELECT value FROM json_each(?))",
    flowStatus.confirmed,
    flowStatus.reversed,
    JSON.stringify(ids),
  ).map((row) => ({ ...row, document: storedContent('production', row) }));
  const tasks = productionTasks(store, [...new Set(documents.flatMap(({ document }) => document.taskId ?? []))]);
  for (const { id, number, status, version, document } of documents) {
    const { taskId, correctionOf, materials, operator, notes } = document;
    facts.set(String(id), {
      id, number, version, reversed: status === flowStatus.reversed,
      taskId, task: taskId === null ? null : tasks.get(taskId) ?? null,
      correctionOf: correctionOf ?? null, materials, operator, notes,
    });
  }
  return facts;
};
