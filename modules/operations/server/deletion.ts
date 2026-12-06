import { rows } from '../schema/rows.js';
// 采购库存的表在删除、初始化时怎么处理（登记接口见 modules/core/server/records/deletion-rules.ts），
// 供应商、采购单、库存品怎么读和库存品什么时候不能归档（登记到删除归档）。由本模块的 index.ts 引入。
import { count, audit, exists, one, registerRecordKinds, registerReset, registerTableDeletion, deletionOps, many, textOf as storedText } from '../../core/server/index.js';
import { lifecycleRegistry } from '../../lifecycle/server/index.js';
import { salesForOperations } from '../../sales/server/index.js';
import { quantityString } from '../../core/shared/index.js';
import { batchRowKey, flowEntityPrefix, movementSource, type purchaseBusinessStatuses } from '../shared/index.js';
import { batchScheduleText, readBatchSchedule } from './batches/batch-schedule.js';
import { readPurchaseLineDocument, recordMovementRevision, touchPurchases, touchStockItems } from './ledger/ledger.js';
import type { DeletionContext, DeletionGraph, DeletionRow, Store } from '../../core/server/index.js';
import { OperationsService } from './service.js';

// 供应商、采购单、库存品能归档、删了留墓碑（modules/core/server/records/kinds/record-kinds.ts）
registerRecordKinds('采购库存', ['suppliers', 'purchases', 'stock_items']);

/** 删除时一行里的一个值（库里读出来的原样）：按 id 分组、找行用它作键 */
type Cell = DeletionRow[string];

/**
 * 删除时保留下来的订货单，这次去掉的是哪几张采购单：规划（下面 after 那条）按读出的那一行订货单记下，
 * 执行时删除引擎改这一行、afterUpdate 拿到的是同一个行对象，按它取出来写审计。只在这一次删除里用，WeakMap 不留旧的。
 */
const detachedPurchases = new WeakMap<DeletionRow, number[]>();
const deletedPurchaseNumbers = new WeakMap<object, ReadonlySet<string | undefined>>();
const batchNow = rows.order_batches.pick({ id: true, number: true, version: true, schedule: true });
const purchaseNumber = rows.purchases.pick({ number: true });
/**
 * 删除里改了订货单（去掉采购单、到货安排去掉只属于它的行、版本号加一）：给订货单记一条审计，和删采购单那条在同一个事务里。
 * 和从订货单移出采购单（batches.ts 的 detach）同一个动作名，来源是数据维护的删除；写清去掉了哪几张、安排少了几行、版本号前后。
 */
function auditBatchDetach(store: Store, ctx: DeletionContext, row: DeletionRow) {
  const purchaseIds = detachedPurchases.get(row) ?? [];
  // 只为从批次移出采购单记这条审计。
  if (!purchaseIds.length) return;
  const now = one(store.db, batchNow, 'SELECT id,number,version,schedule FROM order_batches WHERE rowid=?', row.__rowid);
  if (!now) return;
  const purchaseNumbers = purchaseIds.map((id) => one(store.db, purchaseNumber, 'SELECT number FROM purchases WHERE id=?', id)?.number ?? ''),
    // 改之前的安排：规划时读的那一行（规划登记了要读 schedule 列）
    before = readBatchSchedule(textOf(row.schedule), now.id),
    after = readBatchSchedule(now.schedule, now.id),
    removed = before.length - after.length,
    named = purchaseNumbers.filter(Boolean);
  audit(store, ctx.actor, {
    action: 'detach',
    entity: 'order_batches',
    id: now.id,
    document: {
      purchaseIds,
      purchaseNumbers,
      deleted: false,
      before,
      after,
      version: { before: row.version ?? null, after: now.version },
      reason:
        '删除采购单' +
        (named.length ? ' ' + named.join('、') : '') +
        '，订货单 ' +
        now.number +
        ' 保留：去掉' +
        (purchaseIds.length > 1 ? '这 ' + purchaseIds.length + ' 张采购单' : '这张采购单') +
        (removed > 0 ? '，到货安排去掉只属于它的 ' + removed + ' 行' : '') +
        '，版本号加一',
      requestId: ctx.mark.requestId ?? null,
    },
  });
}

// 流水来源的单据叫法（修订原因里用，和流水页“来源”同一套说法）
const sourceNames: Record<string, string> = {
  flow_arrival: '到货单',
  flow_production: '完工单',
  flow_delivery: '送货单',
  flow_reversal: '撤销记录',
  purchase_return: '采购退货',
};
/** “这笔出库 -1000 只”：方向、带正负号的数量和单位，单位按主键读库存品 */
function movementWords(store: Store, row: DeletionRow) {
  const delta = Number(row.delta_units),
    unit = one(store.db, rows.stock_items.pick({ unit: true }), 'SELECT unit FROM stock_items WHERE id=?', Number(row.item_id))?.unit;
  return (
    '这笔' +
    (delta < 0 ? '出库 -' : '入库 +') +
    quantityString(Math.abs(delta)) +
    (unit ? ' ' + unit : '')
  );
}
/** 一个值写成文字；没有（null、undefined）是空串 */
const textOf = (v: Cell | undefined) => (v == null ? '' : String(v));

/** 影响清单里一笔流水叫什么：库存品名称、出库还是入库、数量和单位、日期 */
function movementLabel(r: DeletionRow, g: Pick<DeletionGraph, 'byId'>) {
  const item = g.byId('stock_items').get(r.item_id),
    delta = Number(r.delta_units),
    unit = textOf(item?.unit);
  return (
    (textOf(item?.name) || '库存品') +
    ' ' +
    (delta < 0 ? '出库 ' : '入库 ') +
    quantityString(Math.abs(delta)) +
    (unit ? ' ' + unit : '') +
    (r.date ? '（' + textOf(r.date) + '）' : '')
  );
}
/**
 * 订货单里的一张采购单（表名“订货单里的采购单”由界面显示）：只有一张采购单的订货单，单号就是采购单号，
 * 只写一遍；几张一起订的写“采购单号（订货单 DG-…）”
 */
function batchMemberLabel(r: DeletionRow, g: Pick<DeletionGraph, 'byId'>) {
  const batch = textOf(g.byId('order_batches').get(r.batch_id)?.number),
    purchase = textOf(g.byId('purchases').get(r.purchase_id)?.number);
  if (!purchase) return batch ? '订货单 ' + batch : '订货单里的一张采购单';
  return !batch || batch === purchase ? purchase : purchase + '（订货单 ' + batch + '）';
}

/** 按 key 列把行分组（订货单的成员按订货单、采购明细按采购单） */
function groupBy(list: DeletionRow[], key: string) {
  const groups = new Map<Cell, DeletionRow[]>();
  for (const r of list) groups.set(r[key], [...(groups.get(r[key]) || []), r]);
  return groups;
}

const suppliersForDeletion = 'SELECT rowid AS __rowid,id,name,version FROM suppliers';
const purchasesForDeletion =
  'SELECT rowid AS __rowid,id,number,supplier_id,customer_order_id,status,version FROM purchases';
const stockItemsForDeletion =
  'SELECT rowid AS __rowid,id,name,kind,unit,product_id,version FROM stock_items';

const flowMovementSources = new Set<string>([
  movementSource.arrival, movementSource.production, movementSource.delivery, movementSource.reversal,
  flowEntityPrefix + 'task',
]);

/** 来源单据已进删除计划。库存流水由采购库存按库存处理方式决定去留。 */
function unlinkMovementSources(g: DeletionGraph, documentIds: ReadonlySet<unknown>, returnIds: ReadonlySet<unknown>) {
  for (const row of g.rows('stock_movements')) {
    if (g.gone('stock_movements', row)) continue;
    const source = row.source_kind;
    const id = Number(row.source_id);
    const removed = source === movementSource.purchaseReturn ? returnIds.has(id) :
      typeof source === 'string' && flowMovementSources.has(source) && documentIds.has(id);
    if (!removed) continue;
    g.countInventoryChoice();
    if (g.policy === 'recalculate') g.remove('stock_movements', row);
    else g.patch('stock_movements', row, { source_kind: movementSource.maintenance, source_id: null });
  }
}

export const movementDeletion = {
  unlinkSources: unlinkMovementSources,
  ids: (g: Pick<DeletionGraph, 'ids'>) => g.ids('stock_movements'),
  removedForDocument(context: { deleted(table: string): readonly DeletionRow[] }, documentId: number) {
    const own = context.deleted('stock_movements').filter(
      (row) => String(row.source_kind).startsWith(flowEntityPrefix) && Number(row.source_id) === documentId,
    );
    if (!own.length) return undefined;
    const out = own.some((row) => Number(row.delta_units) < 0);
    const into = own.some((row) => Number(row.delta_units) >= 0);
    return out && into ? 'both' : out ? 'out' : 'in';
  },
};

export const deletionIds = (graph: Pick<DeletionGraph, 'ids'>) => ({
  get stocks() { return graph.ids('stock_items'); },
  get suppliers() { return graph.ids('suppliers'); },
  get purchases() { return graph.ids('purchases'); },
  get purchaseLines() { return graph.ids('purchase_lines'); },
});

lifecycleRegistry.registerImpactDisplay({
  stock_movements: (row) => ({ direction: Number(row.delta_units) < 0 ? 'out' : 'in' }),
  order_batches(row, action, context) {
    // 保留的订货单并进成员行，单张采购单的同号订货单并进采购单。
    if (action === 'detach') return { partOf: 'order_batch_purchases', keptBatch: String(row.number) };
    let numbers = deletedPurchaseNumbers.get(context);
    if (!numbers) {
      numbers = new Set(context.deleted('purchases').map((purchase) => storedText(purchase.number)));
      deletedPurchaseNumbers.set(context, numbers);
    }
    return numbers.has(storedText(row.number)) ? { partOf: 'purchases' } : {};
  },
  order_batch_purchases(row, _action, { byId, gone }) {
    const batch = byId('order_batches').get(row.batch_id);
    const parent = { partOf: 'purchases' };
    return batch && !gone('order_batches', batch) ? { ...parent, keptBatch: String(batch.number) } : parent;
  },
});

registerTableDeletion({
  module: '采购库存',
  tables: {
    suppliers: {
      record: 'tracked',
      remove: (db, rowid) => db.prepare('DELETE FROM suppliers WHERE rowid=?').run(rowid),
      readForPlan: (db) => many(db, deletionOps.rowSchema, suppliersForDeletion),
      readSelected: (db, id) => one(db, deletionOps.rowSchema, suppliersForDeletion + ' WHERE id=?', id),
      readForAudit: (db, rowid) => one(
        db, deletionOps.rowSchema, 'SELECT rowid AS __rowid,* FROM suppliers WHERE rowid=?', rowid,
      ),
    },
    purchases: {
      record: 'tracked',
      update(db, rowid, values) {
        if (deletionOps.patchFields(values) !== 'customer_order_id') return undefined;
        return db.prepare(
          'UPDATE purchases SET customer_order_id=?,version=version+1 WHERE rowid=?',
        ).run(values.customer_order_id, rowid);
      },
      remove: (db, rowid) => db.prepare('DELETE FROM purchases WHERE rowid=?').run(rowid),
      readForPlan: (db) => many(db, deletionOps.rowSchema, purchasesForDeletion),
      readSelected: (db, id) => one(db, deletionOps.rowSchema, purchasesForDeletion + ' WHERE id=?', id),
      readForAudit: (db, rowid) => one(
        db, deletionOps.rowSchema, 'SELECT rowid AS __rowid,* FROM purchases WHERE rowid=?', rowid,
      ),
    },
    purchase_lines: {
      update(db, rowid, values) {
        switch (deletionOps.patchFields(values)) {
          case 'customer_order_id':
            return db.prepare(
              'UPDATE purchase_lines SET customer_order_id=? WHERE rowid=?',
            ).run(values.customer_order_id, rowid);
          case 'stock_item_id':
            return db.prepare(
              'UPDATE purchase_lines SET stock_item_id=? WHERE rowid=?',
            ).run(values.stock_item_id, rowid);
          case 'customer_order_id,stock_item_id':
            return db.prepare(
              'UPDATE purchase_lines SET customer_order_id=?,stock_item_id=? WHERE rowid=?',
            ).run(values.customer_order_id, values.stock_item_id, rowid);
          default: return undefined;
        }
      },
      remove: (db, rowid) => db.prepare('DELETE FROM purchase_lines WHERE rowid=?').run(rowid),
      readForPlan: (db) => many(
        db, deletionOps.rowSchema,
        'SELECT rowid AS __rowid,id,purchase_id,stock_item_id,customer_order_id,document FROM purchase_lines',
      ),
    },
    stock_items: {
      record: 'tracked',
      remove: (db, rowid) => db.prepare('DELETE FROM stock_items WHERE rowid=?').run(rowid),
      readForPlan: (db) => many(db, deletionOps.rowSchema, stockItemsForDeletion),
      readSelected: (db, id) => one(db, deletionOps.rowSchema, stockItemsForDeletion + ' WHERE id=?', id),
      readForAudit: (db, rowid) => one(
        db, deletionOps.rowSchema, 'SELECT rowid AS __rowid,* FROM stock_items WHERE rowid=?', rowid,
      ),
    },
    stock_movements: {
      independentImpact: true,
      update(db, rowid, values) {
        switch (deletionOps.patchFields(values)) {
          case 'customer_order_id':
            return db.prepare(
              'UPDATE stock_movements SET customer_order_id=? WHERE rowid=?',
            ).run(values.customer_order_id, rowid);
          case 'purchase_line_id':
            return db.prepare(
              'UPDATE stock_movements SET purchase_line_id=? WHERE rowid=?',
            ).run(values.purchase_line_id, rowid);
          case 'customer_order_id,purchase_line_id':
            return db.prepare(
              'UPDATE stock_movements SET customer_order_id=?,purchase_line_id=? WHERE rowid=?',
            ).run(values.customer_order_id, values.purchase_line_id, rowid);
          case 'source_id,source_kind':
            return db.prepare(
              'UPDATE stock_movements SET source_id=?,source_kind=? WHERE rowid=?',
            ).run(values.source_id, values.source_kind, rowid);
          case 'customer_order_id,source_id,source_kind':
            return db.prepare(
              'UPDATE stock_movements SET customer_order_id=?,source_id=?,source_kind=? WHERE rowid=?',
            ).run(values.customer_order_id, values.source_id, values.source_kind, rowid);
          case 'purchase_line_id,source_id,source_kind':
            return db.prepare(
              'UPDATE stock_movements SET purchase_line_id=?,source_id=?,source_kind=? WHERE rowid=?',
            ).run(values.purchase_line_id, values.source_id, values.source_kind, rowid);
          case 'customer_order_id,purchase_line_id,source_id,source_kind':
            return db.prepare(
              'UPDATE stock_movements SET customer_order_id=?,purchase_line_id=?,source_id=?,source_kind=? WHERE rowid=?',
            ).run(values.customer_order_id, values.purchase_line_id, values.source_id, values.source_kind, rowid);
          default: return undefined;
        }
      },
      remove: (db, rowid) => db.prepare('DELETE FROM stock_movements WHERE rowid=?').run(rowid),
      readForPlan: (db) => many(db, deletionOps.rowSchema, 'SELECT rowid AS __rowid,* FROM stock_movements'),
    },
    order_batches: {
      update(db, rowid, values) {
        if (deletionOps.patchFields(values) !== 'schedule') return undefined;
        return db.prepare(
          'UPDATE order_batches SET schedule=?,version=version+1 WHERE rowid=?',
        ).run(values.schedule, rowid);
      },
      remove: (db, rowid) => db.prepare('DELETE FROM order_batches WHERE rowid=?').run(rowid),
      readForPlan: (db) => many(
        db, deletionOps.rowSchema,
        'SELECT rowid AS __rowid,id,number,supplier_id,schedule,version FROM order_batches',
      ),
    },
    order_batch_purchases: {
      remove: (db, rowid) => db.prepare('DELETE FROM order_batch_purchases WHERE rowid=?').run(rowid),
      readForPlan: (db) => many(db, deletionOps.rowSchema, 'SELECT rowid AS __rowid,batch_id,purchase_id FROM order_batch_purchases'),
    },
  },
  // 管理员改写、删除库存流水都要留修订记录
  // 原因里写清这笔是入库还是出库、带正负号的数量（修订记录表的数量列只写大小），和流水详情上的“数量”对得上
  beforeUpdate(store, ctx, table, row, values) {
    if (table !== 'stock_movements') return;
    const which = movementWords(store, row);
    recordMovementRevision(
      store,
      ctx.actor,
      values.source_kind === 'database-maintenance'
        ? (sourceNames[textOf(row.source_kind)] || '来源单据') +
            '删除，' +
            which +
            '留着、库存数量不动，改成“系统维护”流水'
        : '关联记录删除，' + which + '只解除关联、库存数量不动',
      row,
      values,
    );
  },
  // 流水删了（“库存改回”），这个库存品的结余就变了：版本号加一，删除前打开着的核对入库、登记完工预览
  // （摘要按库存品版本算）确认时报“已变化”，库存编辑窗保存时提示刷新。同一个库存品删几笔就加几次，只要变了就行
  beforeRemove(store, ctx, table, row) {
    if (table !== 'stock_movements') return;
    recordMovementRevision(store, ctx.actor, '随关联记录删除，' + movementWords(store, row) + '一起删掉', row, null);
    touchStockItems(store, [Number(row.item_id)]);
  },
  // 采购明细自己没有版本号：改了它，所属采购单版本加一，删除前打开着的编辑窗保存时会提示刷新。
  // 明细按行关联的客户订单（customer_order_id）是可空外键：订单删了，通用的外键规划把它置空，也走到这里
  // 订货单（有版本号，删除引擎改它时已经加一）：记下改动时间，再给订货单记一条审计（auditBatchDetach）
  afterUpdate(store, ctx, table, row) {
    if (table === 'purchase_lines') touchPurchases(store, [Number(row.purchase_id)], new Date().toISOString());
    if (table === 'order_batches') {
      store.db.prepare('UPDATE order_batches SET updated_at=? WHERE rowid=?').run(ctx.at, row.__rowid);
      auditBatchDetach(store, ctx, row);
    }
  },
  // 库存流水、采购明细、批次成员没有单号和名称：用库存品、所属采购单、批次号给人看
  label(table, r, g) {
    if (table === 'stock_movements') return movementLabel(r, g);
    if (table === 'purchase_lines') {
      const doc = readPurchaseLineDocument(textOf(r.document), Number(r.id));
      return [textOf(g.byId('purchases').get(r.purchase_id)?.number), doc.name].filter(Boolean).join(' ') || textOf(r.id);
    }
    if (table === 'order_batch_purchases') return batchMemberLabel(r, g);
  },
  planners: [
    {
      // 成品一定关联产品（库上有约束），产品删了它的成品库存不能只解除关联、留成没有产品的成品，跟着一起删；
      // 库存品删了，它的流水再按外键跟着删（和直接删这个库存品一样）。放在通用的外键步骤（order 60）前面
      phase: 'cascade',
      order: 20,
      run(g) {
        const { products } = salesForOperations.deletionIds(g);
        if (!products.size) return;
        let progress = false;
        for (const item of g.rows('stock_items'))
          if (item.product_id != null && products.has(item.product_id) && !g.gone('stock_items', item))
            progress = g.remove('stock_items', item) || progress;
        return progress;
      },
    },
    {
      // 订货批次：采购单删了就从批次里去掉（按外键删了成员），批次里一张采购单都不剩就一起删
      phase: 'cascade',
      order: 80,
      run(g) {
        // 批次成员表没有 id 列：ids() 里是 undefined，但只要有标成要删的行就不是空的
        if (!g.ids('order_batch_purchases').size) return;
        let progress = false;
        const members = groupBy(g.rows('order_batch_purchases'), 'batch_id');
        for (const batch of g.rows('order_batches')) {
          const list = members.get(batch.id) || [];
          if (!g.gone('order_batches', batch) && list.length && list.every((m) => g.gone('order_batch_purchases', m)))
            progress = g.remove('order_batches', batch) || progress;
        }
        return progress;
      },
    },
    {
      // 订货单里去掉了采购单、订货单还留着（里面还有别的采购单）：到货安排里只属于去掉的采购单的行一起去掉
      // （剩下的采购单明细里已经没有这一行），订货单改一次，版本号加一（删除引擎按版本列自动加）。
      // 打开着的到货安排窗口保存时提示“已更新，请刷新”，不会报“有一行不在这份订货单里”；订货单详情也不留孤立的安排行。
      // 剩下的行照旧：数量比安排的少了，详情按订购数截掉多出来的（modules/operations/shared/order-batch.ts 的 scheduleView）。
      // 安排是按现在库里的内容算的、不带时间，预览和执行算出来一样，范围摘要对得上。
      phase: 'after',
      order: 30,
      run(g) {
        const members = g.rows('order_batch_purchases');
        const touched = new Set(members.filter((m) => g.gone('order_batch_purchases', m)).map((m) => m.batch_id));
        if (!touched.size) return;
        const lines = groupBy(g.rows('purchase_lines').filter((l) => !g.gone('purchase_lines', l)), 'purchase_id');
        for (const batch of g.rows('order_batches')) {
          if (!touched.has(batch.id) || g.gone('order_batches', batch)) continue;
          const keys = new Set(
            members
              .filter((m) => m.batch_id === batch.id && !g.gone('order_batch_purchases', m))
              .flatMap((m) => lines.get(m.purchase_id) || [])
              .map((l) => batchRowKey(readPurchaseLineDocument(textOf(l.document), Number(l.id)))),
          );
          const batchId = Number(batch.id),
            schedule = readBatchSchedule(textOf(batch.schedule), batchId);
          detachedPurchases.set(
            batch,
            members.filter((m) => m.batch_id === batch.id && g.gone('order_batch_purchases', m)).map((m) => Number(m.purchase_id)),
          );
          g.patch('order_batches', batch, {
            schedule: batchScheduleText(schedule.filter((e) => keys.has(e.rowKey)), '订货单 ' + batchId),
          });
        }
      },
    },
  ],
});

lifecycleRegistry.registerReader('采购库存', 'suppliers', (store, include, ids) => new OperationsService(store).suppliers(include, ids));
lifecycleRegistry.registerReader('采购库存', 'purchases', (store, include, ids) =>
  new OperationsService(store).views.purchases(include, ids),
);
lifecycleRegistry.registerReader('采购库存', 'stock_items', (store, include, ids) =>
  new OperationsService(store).views.items(include, ids),
);
// 库存品什么时候不能归档（挂着没核对的单据、成品还有没做完的生产任务由单据流转登记，排在 10、30）：
// 还有库存先把库存处理掉，不提删除：删库存品会连流水一起删，账就对不上了
lifecycleRegistry.registerArchiveBlocker({
  module: '采购库存',
  entity: 'stock_items',
  order: 20,
  check: (_store, _id, row) => (row.balanceUnits !== 0 ? '库存还不是零，不能归档；先出库或盘点清零，再归档。' : null),
});
const cancelled: (typeof purchaseBusinessStatuses)[number] = '已取消';
lifecycleRegistry.registerArchiveBlocker({
  module: '采购库存',
  entity: 'stock_items',
  order: 40,
  check: (store, id) =>
    exists(
      store.db,
      'SELECT 1 FROM purchase_lines l JOIN purchases p ON p.id=l.purchase_id WHERE l.stock_item_id=? AND l.received_units<l.quantity_units AND p.status!=? LIMIT 1',
      id,
      cancelled,
    )
      ? '这个库存品还有没到齐的采购，不能归档'
      : null,
});

registerReset({
  module: '采购库存',
  priority: 40,
  tables: {
    order_batch_purchases: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM order_batch_purchases'),
      clear: (db) => db.exec('DELETE FROM order_batch_purchases'),
    },
    order_batches: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM order_batches'),
      clear: (db) => db.exec('DELETE FROM order_batches'),
    },
    stock_movement_revisions: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM stock_movement_revisions'),
      clear: (db) => db.exec('DELETE FROM stock_movement_revisions'),
    },
    stock_movements: {
      systemStatusRank: 60,
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM stock_movements'),
      clear: (db) => db.exec('DELETE FROM stock_movements'),
    },
    purchase_lines: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM purchase_lines'),
      clear: (db) => db.exec('DELETE FROM purchase_lines'),
    },
    stock_items: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM stock_items'),
      clear: (db) => db.exec('DELETE FROM stock_items'),
    },
    purchases: {
      systemStatusRank: 50,
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM purchases'),
      clear: (db) => db.exec('DELETE FROM purchases'),
    },
    suppliers: {
      systemStatusRank: 40,
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM suppliers'),
      clear: (db) => db.exec('DELETE FROM suppliers'),
    },
  },
});
