// 单据库里内容的结构怎么用（只有服务端用）：写之前按种类核对内容（contentOf），读库时核对 document 列并带上种类
// （flowDocumentSchema，财务取数经插座 flowForFinanceFacts 的 financeContract 拿），按视图改好的单据取回内容（flowDocumentOfView）。
// 结构本身在共用层 modules/flow/shared/flow-document.ts（视图结构两端都用，和它同一份字段）。
import type { z } from 'zod';
import { flowContentSchema, type FlowDocument, type FlowDocuments, type FlowDocView, type FlowRow, type TaskDerived } from '../../shared/flow-document.js';
import type { FlowKind } from '../../shared/index.js';

/** 每种单据库里内容的结构（不带种类）：共用层带种类的结构去掉种类，字段只在共用层写一份 */
const documentContents = {
  arrival: flowContentSchema('arrival').omit({ kind: true }),
  task: flowContentSchema('task').omit({ kind: true }),
  production: flowContentSchema('production').omit({ kind: true }),
  delivery: flowContentSchema('delivery').omit({ kind: true }),
};

/** 每种单据的内容按库里的结构核对（服务端写单据前用，modules/flow/server/documents/document-store.ts） */
export const contentOf: { [K in FlowKind]: (raw: unknown) => FlowDocuments[K] } = {
  arrival: (raw) => documentContents.arrival.parse(raw),
  task: (raw) => documentContents.task.parse(raw),
  production: (raw) => documentContents.production.parse(raw),
  delivery: (raw) => documentContents.delivery.parse(raw),
};

/** 读出来带上种类的结构（种类不在 JSON 里，按行上的 kind 列补上） */
const documentSchemas = {
  arrival: documentContents.arrival.transform((c) => ({ ...c, kind: 'arrival' as const })),
  task: documentContents.task.transform((c) => ({ ...c, kind: 'task' as const })),
  production: documentContents.production.transform((c) => ({ ...c, kind: 'production' as const })),
  delivery: documentContents.delivery.transform((c) => ({ ...c, kind: 'delivery' as const })),
};
/**
 * 一种单据库里内容的结构（纯结构，不读库）：核对 document 列解析出来的对象，带上种类。
 * 服务端读库时交给 parseStoredJson（modules/core/server），对不上报服务端错误，不当成“输入不对”。
 */
export function flowDocumentSchema<K extends FlowKind>(kind: K): z.ZodType<FlowDocument<K>>;
export function flowDocumentSchema(kind: FlowKind): z.ZodType<FlowDocument> {
  switch (kind) {
    case 'arrival':
      return documentSchemas.arrival;
    case 'task':
      return documentSchemas.task;
    case 'production':
      return documentSchemas.production;
    case 'delivery':
      return documentSchemas.delivery;
  }
}

/** 视图里不是单据内容的字段：行上的列和派生字段（单据日期两边都有，算内容） */
const viewOnly: Record<Exclude<keyof FlowRow | keyof TaskDerived, 'date'>, true> = {
  id: true,
  number: true,
  status: true,
  version: true,
  actorName: true,
  createdAt: true,
  updatedAt: true,
  archived: true,
  actualDate: true,
  hasProduction: true,
  actualStartDate: true,
  actualCompletionDate: true,
  completed: true,
  pendingCompleted: true,
  progress: true,
};
/**
 * 按视图改好的单据取回单据内容：去掉行上的列和派生字段，按库里的单据结构核对（本机管理员连带改单据时用）。
 */
export function flowDocumentOfView(view: FlowDocView): FlowDocument {
  const content: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(view)) if (key !== 'kind' && !Object.hasOwn(viewOnly, key)) content[key] = value;
  return flowDocumentSchema(view.kind).parse(content);
}
