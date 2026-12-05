import type { FlowDocView } from '../shared/index.js';
import { readFlowCatalog } from './flow-api';
import type { CatalogReaders } from '../../core/web/index';

type CatalogLists = {
  tasks: FlowDocView<'task'>[];
  pendingDeliveries: FlowDocView<'delivery'>[];
};

/** 按种类读的单据列表：服务端已经按 kind 筛好，这里按种类认出类型 */
const ofKind =
  <K extends FlowDocView['kind']>(kind: K) =>
  (docs: FlowDocView[]) =>
    docs.filter((d): d is FlowDocView<K> => d.kind === kind);

export const flowCatalog: CatalogReaders<CatalogLists> = {
  // 没做完的生产任务（单据页生产任务“待处理”同一个口径）：登记完工、挂任务的下拉只要这些，已挂着的按编号补读（lookup-refs.ts）
  tasks: (scope) => readFlowCatalog({ kind: 'task', scope: 'open', ...scope }).then(ofKind('task')),
  pendingDeliveries: (scope) =>
    readFlowCatalog({ kind: 'delivery', status: 'draft', ...scope }).then(ofKind('delivery')),
};
