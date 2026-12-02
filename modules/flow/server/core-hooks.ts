import { rows } from '../schema/rows.js';
import { count, many, registries, type Store } from '../../core/server/index.js';

function documentNumbers(store: Store, ids: readonly number[]) {
  const found = many(
    store.db,
    rows.flow_documents.pick({ id: true, number: true }),
    'SELECT id,number FROM flow_documents WHERE id IN (SELECT value FROM json_each(?))',
    JSON.stringify(ids),
  );
  return new Map(found.map(({ id, number }) => [id, { name: number }]));
}

registries.autoIds.register('单据流转', 'flow_documents', (db) => count(db, 'SELECT COALESCE(MAX(rowid),0) FROM flow_documents'));
registries.autoIds.register('单据流转', 'purchase_returns', (db) => count(db, 'SELECT COALESCE(MAX(rowid),0) FROM purchase_returns'));

registries.operationLabels.register('单据流转', {
  actions: [
    ['POST', /^\/order-batches\/[^/]+\/receive$/, '登记到货'],
    ['POST', /^\/flow\/[^/]+\/correct(ion-preview)?$/, '更正单据'],
    ['POST', /^\/flow\/task$/, '安排生产'],
    ['POST', /^\/flow\/delivery$/, '安排送货'],
    ['POST', /^\/flow\/production-completion\//, '登记完工'],
    ['POST', /^\/flow\/returns\/[^/]+\/reverse$/, '撤销采购退货'],
    ['POST', /^\/flow\/returns$/, '采购退货'],
    ['POST', /^\/flow\/[^/]+\/reverse$/, '撤销单据'],
    ['POST', /^\/flow\/[^/]+\/confirm$/, '核对入库'],
    ['POST', /^\/flow\/[^/]+\/delivered$/, '确认送达'],
    ['POST', /^\/flow\/[^/]+\/cancel$/, '取消单据'],
    ['POST', /^\/flow\/batch$/, '归档或恢复单据'],
    ['*', /^\/flow\/[^/]+\/schedule$/, '排日期'],
    ['POST', /^\/flow\/[^/]+\/info$/, '改单据说明'],
  ],
  resources: [['/flow/stock-batches', '成品批次'], ['/flow/arrival-records', '到货记录'], ['/flow', '单据']],
});

registries.auditHistory.register('单据流转', { flow: documentNumbers });
