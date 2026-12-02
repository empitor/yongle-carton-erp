import type { FlowDocView } from '../shared/index.js';
import { readFlowCatalog } from './flow-api';
import type { CatalogReaders } from '../../core/web/index';

type CatalogLists = {
  tasks: FlowDocView<'task'>[];
  productions: FlowDocView<'production'>[];
  pendingDeliveries: FlowDocView<'delivery'>[];
};

/** 按种类读的单据列表：服务端已经按 kind 筛好，这里按种类认出类型 */
const ofKind =
  <K extends FlowDocView['kind']>(kind: K) =>
  (docs: FlowDocView[]) =>
    docs.filter((d): d is FlowDocView<K> => d.kind === kind);

export const flowCatalog: CatalogReaders<CatalogLists> = {
  tasks: (scope) => readFlowCatalog({ kind: 'task', ...scope }).then(ofKind('task')),
  productions: (scope) => readFlowCatalog({ kind: 'production', ...scope }).then(ofKind('production')),
  pendingDeliveries: (scope) =>
    readFlowCatalog({ kind: 'delivery', status: 'draft', ...scope }).then(ofKind('delivery')),
};
