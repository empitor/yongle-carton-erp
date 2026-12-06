import { salesForOverview } from '../../sales/server/index.js';
import { z } from 'zod';
import {
  AppError, parseStoredJson, registries, requireSignedIn, type Actor, type Store,
} from '../../core/server/index.js';
import { financeOnlyAccount, type AuditSource } from '../../core/shared/index.js';
import { lifecycleForOverview } from '../../lifecycle/server/index.js';
import { flowKinds, isFlowKind, recordKinds } from '../../flow/shared/index.js';
import { flowForOverview } from '../../flow/server/index.js';
import { flowEntity, flowStatus } from '../../flow/shared/index.js';
import { recordEntities } from '../../operations/shared/index.js';
import { operationsForOverview } from '../../operations/server/index.js';
import { historyRefs } from './history-refs.js';

/** 单据流转交给业务总览的单据读法 */
type FlowDocuments = ReturnType<typeof flowForOverview.documents>;

/** 记录上的修改历史最多列几条（新的在前） */
const RECORD_HISTORY_LIMIT = 50;
/** 审计内容是写进去时 JSON.stringify 的，读出来一定是 JSON 值 */
const auditDetail = z.json();
const plainObject = z.record(z.string(), auditDetail);
/** 审计来源在修改历史里的叫法（界面和助手看到的都是这几个字） */
const auditSourceNames: Record<AuditSource, string> = {
  page: '页面',
  assistant: '助手',
  'data-management': '数据管理',
  system: '系统',
};

/** 审计的一行整理成修改历史的一条（记录上的修改历史和按人按时间查共用）。 */
function historyEntry(r: ReturnType<typeof registries.auditHistory.forRecord>[number]) {
  // 审计来源（页面、助手、数据管理、系统，modules/core/shared/audit-sources.ts）只给中文叫法，界面据此加小标签，助手看到的也是这几个字；
  // 数据管理记审计用的 origin 不给
  const raw = parseStoredJson(auditDetail, r.document, `business_audit.document（第 ${r.id} 条）`);
  const plain = plainObject.safeParse(raw);
  let detail: z.output<typeof auditDetail> = raw;
  if (plain.success) {
    const { origin: _origin, ...rest } = plain.data;
    detail = rest;
  }
  return { at: r.at, actorName: r.actor_name, action: r.action, sourceLabel: auditSourceNames[r.source], detail };
}

/**
 * 按人、按时间段查修改记录（助手的 history.records，只给超级管理员，调用方核对）。from、to 是审计时间（ISO），
 * 左闭右开；一次最多 limit 条，新的在前。不给全表：时间段必填。
 */
export function auditTrail(
  store: Store,
  filter: { from: string; to: string; actorName?: string },
  page: { limit: number; offset: number },
) {
  const { total, rows } = registries.auditHistory.trail(store, filter, page);
  const history = rows.map((r) => ({ ...historyEntry(r), entity: r.entity, recordId: r.record_id }));
  return { total, history, historyRefs: historyRefs(store, history.map((h) => h.detail)) };
}

/** 能看业务记录的人就能看它的关联和修改历史（只读账号也行，用户定的）；纯财务账号看不到业务记录。页面和助手都用这一个判断。 */
export function requireRecordReader(who: Actor | null | undefined) {
  if (financeOnlyAccount(requireSignedIn(who))) throw new AppError('当前账号没有执行此操作的权限。', 403, 'permission');
}

/** 能列进“关联记录”的一条：档案、订单、采购单、库存品、单据都有的几项，单据和订单另有显示状态用的几项 */
type Linkable = {
  id: number;
  version: number;
  number?: string;
  name?: string;
  status?: string;
  archived?: boolean;
  shippingProgress?: string;
  businessStatus?: string;
  effective?: boolean;
  shippedAt?: string | null;
  deliveredAt?: string | null;
  quantity?: string;
  completed?: string;
};

/** 关联记录的清单：同一条只列一次，这条记录自己不列 */
function relatedList(module: string, id: number) {
  const related: ReturnType<typeof relatedEntry>[] = [];
  const add = (m: string, r: Linkable, direction = 'related') => {
    if (m === module && r.id === id) return;
    if (!related.some((x) => x.module === m && x.id === r.id)) related.push(relatedEntry(m, r, direction));
  };
  return { related, add };
}

function relatedEntry(module: string, r: Linkable, direction: string) {
  return {
    module,
    id: r.id,
    version: r.version,
    name: r.number || r.name,
    status: r.status,
    archived: !!r.archived,
    direction,
    // 只给界面显示用（算出和列表一样的状态叫法：部分发货、送货中、已送达、生产进度……）
    view: {
      shippingProgress: r.shippingProgress,
      businessStatus: r.businessStatus,
      effective: r.effective,
      shippedAt: r.shippedAt,
      deliveredAt: r.deliveredAt,
      quantity: r.quantity,
      completed: r.completed,
    },
  };
}

/** 这条记录的版本号；不存在（单据种类和模块对不上也算）报 404 */
function recordVersion(store: Store, flow: FlowDocuments, module: string, id: number) {
  const kind = flowKinds.find((k) => k === module);
  if (kind) {
    const doc = flow.get(id);
    if (doc.kind !== kind) throw new AppError('记录不存在。', 404);
    return doc.version;
  }
  const entity = recordEntities.find((e) => e === module);
  const record = entity ? lifecycleForOverview.businessRecords(store, entity, [id], true).at(0) : undefined;
  if (!record) throw new AppError('记录不存在。', 404);
  return record.version;
}

/** 关联到的订单编号：订单自己；客户的订单、用到这个产品的订单 */
function relatedOrderIds(store: Store, module: string, id: number) {
  if (module === 'orders') return [id];
  if (module === 'customers') return salesForOverview.orderIdsFor(store, { customerId: id });
  if (module === 'products') return salesForOverview.orderIdsFor(store, { productIds: [id] });
  return [];
}

/** 关联到的采购单：给这些订单订料的，加上这张采购单自己、这家供应商的、订了这个库存品的 */
function relatedPurchases(store: Store, module: string, id: number, orderIds: number[]) {
  const ids = operationsForOverview.relatedPurchaseIds(store.db, {
    orderIds,
    purchaseId: module === 'purchases' ? id : undefined,
    supplierId: module === 'suppliers' ? id : undefined,
    stockId: module === 'stock_items' ? id : undefined,
  });
  return operationsForOverview.stock(store).views.purchases(true, ids);
}

/** 单据的上游列（flow_refs）和对应的记录类别 */
const parentColumns = [
  ['order_id', 'orders'],
  ['customer_id', 'customers'],
  ['product_id', 'products'],
  ['supplier_id', 'suppliers'],
  ['stock_id', 'stock_items'],
  ['purchase_id', 'purchases'],
] as const;

/** 单据的上游：它挂着的订单、客户、产品、供应商、库存品、采购单和生产任务 */
function addUpstream(store: Store, flow: FlowDocuments, id: number, add: (m: string, r: Linkable, direction: string) => void) {
  const parentRefs = flowForOverview.parentLinks(store, id);
  const valuesOf = (pick: (r: (typeof parentRefs)[number]) => number | null) => [
    ...new Set(
      parentRefs.flatMap((r) => {
        const value = pick(r);
        return value ? [value] : [];
      }),
    ),
  ];
  const parentRecords = new Map(
    parentColumns.map(([column, parent]) => {
      const ids = valuesOf((r) => r[column]);
      const records = parent === 'orders'
        ? salesForOverview.trackOrders(store, salesForOverview.records(store).ordersByIds(ids, true))
        : lifecycleForOverview.businessRecords(store, parent, ids, true);
      return [parent, new Map<number, Linkable>(records.map((r) => [r.id, r]))];
    }),
  );
  const parentTasks = new Map(flow.list(undefined, true, undefined, valuesOf((r) => r.task_id)).map((task) => [task.id, task]));
  for (const ref of parentRefs) {
    for (const [column, parent] of parentColumns) {
      const value = ref[column];
      const row = value ? parentRecords.get(parent)?.get(value) : undefined;
      if (row) add(parent, row, 'upstream');
    }
    const task = ref.task_id ? parentTasks.get(ref.task_id) : undefined;
    if (task) add('task', task, 'upstream');
  }
}

/** 一张单据挂着的订单：生产任务的几张订单、送货单明细的订单 */
function documentOrderIds(d: ReturnType<FlowDocuments['list']>[number]) {
  if (d.kind === 'task') return d.orderIds;
  if (d.kind === 'delivery') return d.lines.map((l) => l.orderId);
  return [];
}

/** 页面与助手共享真实关联和审计；物理删除影响由独立维护服务统一计算。 */
export function recordContext(store: Store, module: string, id: number, who: Actor | null | undefined) {
  requireRecordReader(who);
  const recordModule = z.enum(recordKinds).parse(module);
  const flow = flowForOverview.documents(store),
    physical = isFlowKind(recordModule),
    entity = isFlowKind(recordModule) ? flowEntity(recordModule) : module,
    version = recordVersion(store, flow, recordModule, id);
  const { related, add } = relatedList(module, id);
  const orderIds = relatedOrderIds(store, module, id);
  if (module === 'customers' || module === 'products')
    for (const order of salesForOverview.trackOrders(store, salesForOverview.records(store).ordersByIds(orderIds, true))) add('orders', order);
  const purchases = relatedPurchases(store, module, id, orderIds);
  for (const p of purchases) add('purchases', p);
  const purchaseIds = purchases.map((p) => p.id);
  // 关联单据按主键读、按列表同一口径组装（生产任务的完工数、进度和任务列表一致），顺序是日期新的在前
  const docIds = flowForOverview.relatedDocumentIds(store, { orderIds, purchaseIds, record: { module, id } });
  const docs = flow.list(undefined, true, undefined, [...docIds]);
  for (const d of docs) add(d.kind, d);
  if (physical) addUpstream(store, flow, id, add);
  // 一个任务/送货单可包含多个订单；完整展示扩展影响，不能隐藏共同引用。
  const orderRows = salesForOverview.records(store).ordersByIds([...new Set(docs.flatMap(documentOrderIds))], true);
  const orders = new Map(salesForOverview.trackOrders(store, orderRows).map((o) => [o.id, o]));
  for (const d of docs)
    for (const orderId of documentOrderIds(d)) {
      const order = orders.get(orderId);
      if (order) add('orders', order);
    }
  if (module === 'products')
    for (const s of operationsForOverview.stock(store).views.items(true, operationsForOverview.finishedIdsOfProducts(store, [id])))
      add('stock_items', s);
  // 单据的审计记在 flow_<模块> 上，别的记录记在表名上（走 (entity,record_id) 索引）
  const history = registries.auditHistory.forRecord(store, entity, id, RECORD_HISTORY_LIMIT).map(historyEntry);
  return {
    module,
    id,
    version,
    related,
    history,
    // 修改历史里引用到的客户、产品、订单、单据的名称或单号，界面把审计内容逐项写成中文时用（只读，按表一次查齐）
    historyRefs: historyRefs(store, history.map((h) => h.detail), { module, id }),
    // “关联记录与修改历史”窗口顶上的一句说明：这条记录改了、归档、删除各会怎样，用普通话说
    archiveEffect: physical
      ? '这张单据改了，关联的订单进度和库存会跟着更新。归档只是收起来不显示，能恢复；删除不能恢复，删之前会列出一起处理的记录，核对后才删。'
      : '归档只是收起来不显示，能恢复；删除不能恢复，删之前会列出一起删掉和保留下来的记录，核对后才删。',
    alternatives: related
      .filter((r) => isFlowKind(r.module))
      .map(({ view: _view, ...r }) => ({ ...r, action: r.status === flowStatus.confirmed ? 'reverse' : 'archive' })),
  };
}
