import { randomUUID } from 'node:crypto';
import type { Actor, Store } from '../../../core/server/index.js';
import { AppError, audit } from '../../../core/server/index.js';
import { quantityUnits } from '../../../core/shared/index.js';
import type { Order } from '../../../sales/shared/index.js';
import { flowEntity, flowStatus, type FlowDocView } from '../../shared/index.js';
import { deliverySites } from '../../shared/delivery-plan.js';
import { movementSource } from '../../../operations/shared/index.js';
import { stockLedger, operationsForFlow } from '../../../operations/server/index.js';
import { referencingDocuments } from '../documents/document-lookups.js';
import { lifecycleFields } from './flow-snapshot.js';
import { carryOverFlowDocument, replaceFlowDocument } from './maintenance-writes.js';
import { FlowService } from './service.js';
import { deliveryDestination } from './validate-delivery.js';

/*
 * 本机管理员改订单时连带改单据：送货单、生产任务和它们的库存流水跟着订单的新明细、新客户走。
 * 客户产品订单保存订单时经登记的钩子（sales-hooks.ts → sales-order-cascade.ts）在同一事务里调用这些函数。这里只改单据内容、改挂流水，不另记新流水。
 */

type Delivery = FlowDocView<'delivery'>;
type DeliveryLine = Delivery['lines'][number];
type Movement = ReturnType<typeof operationsForFlow.sourceMovements>[number];
/** 拿走的行的出库改挂到哪张新送货单；null 是改成独立的“系统维护”流水 */
type MoveTo = { id: number; number: string } | null;

/** 这张送货单名下的出库流水（按顺序号） */
const ownMovements = (store: Store, d: Delivery) =>
  operationsForFlow.sourceMovements(store.db, { kinds: [movementSource.delivery], ids: [String(d.id)] });

/**
 * 送货单只留下 lines 这几行（改订单时删了明细，或者订单换客户、把它的行拆到另一张送货单 moveTo）。
 * 只有已出库的送货单（confirmed）要动库存流水，按（库存品，订单）一组一组核对；不同订单的出库不合并，成本才归得到各自的订单：
 * - 这一组的行一行没少：流水原样留着，不改写；
 * - 拿走的行：它那笔出库整笔改挂，流水号、顺序号、数量、关联订单都不变（顺序号变了，成本计算会把它当成
 *   算完成本以后才补登的）。有 moveTo 就改挂到新送货单上，备注里的单号跟着换成新单的；没有（改订单删了明细）
 *   就改成独立的“系统维护”流水，货已经出去了，库存数量不动，备注还留着原来的送货单号；
 * - 流水和明细对不上（合计不等，或者有行要拿走的那一组不是一行一笔）：不猜、不另记新流水，整个改订单失败。
 *   现在的写法（出库、更正、改挂）写出来的送货单都是一行一笔，对不上只可能是有人直接改了库，所以提示先撤销这张送货单，
 *   改完订单按实际重新安排送货，不留“保存一次就重写流水”的入口。全部核对完才动手。
 * 每一笔改挂都留修订记录；末尾记一条单据级的审计。返回拿走的流水号。
 * 别的状态只改单据内容，不动流水：待送货、已取消的送货单没有流水；已撤销的送货单名下是出库和冲销两组流水，
 * 合计为 0，两组原样留在这张单上。只拆出库、不拆冲销的话，原单和拆出的新单各自的合计就不是 0 了，
 * 以后删其中一张并选“库存一起改回”，库存会凭空多出来或少掉。
 */
export function retainDeliveryLines(store: Store, d: Delivery, lines: DeliveryLine[], actor: Actor, moveTo: MoveTo = null) {
  const detached = d.status === 'confirmed' ? detachMovements(store, { d, lines, actor, moveTo }) : [];
  replaceFlowDocument(store, d.id, {
    ...d,
    lines,
    // 已出库的：单据里记的流水号跟着换成现在还在这张单名下的那几笔
    ...(d.status === 'confirmed' ? { movements: ownMovements(store, d).map((m) => m.id) } : {}),
  });
  const flow = new FlowService(store);
  flow.maintenanceReferences(d.id);
  // 单据少了行、换了流水号：记一条单据级的审计，带改之前和改之后
  audit(store, actor, {
    action: 'remove-delivery-lines',
    entity: flowEntity('delivery'),
    id: d.id,
    document: {
      before: d,
      after: flow.get(d.id),
      movedMovements: detached,
      movedTo: moveTo ? { id: moveTo.id, number: moveTo.number } : null,
    },
  });
  return detached;
}

/** 拿走的行的出库整笔改挂（规则见 retainDeliveryLines），每一笔留修订记录；返回改挂的流水号 */
function detachMovements(store: Store, job: { d: Delivery; lines: DeliveryLine[]; actor: Actor; moveTo: MoveTo }) {
  const { d, moveTo } = job;
  const leaving = leavingMovements(d, job.lines, ownMovements(store, d));
  const reason = (moveTo ? '拆分送货单 ' : '调整送货单 ') + d.number,
    sourceKind = moveTo ? movementSource.delivery : movementSource.maintenance,
    sourceId = moveTo ? String(moveTo.id) : null;
  // 出库流水的备注是“单号 · 说明”（出库确认、更正都这么写）
  const prefix = d.number + ' · ';
  return leaving.map((m) => {
    // 改挂到新送货单：备注里的单号跟着换成新单的，和来源对得上；不是这个写法的备注原样留着
    const notes = moveTo && m.notes.startsWith(prefix) ? moveTo.number + ' · ' + m.notes.slice(prefix.length) : undefined;
    stockLedger.recordMovementRevision(store, job.actor, reason, m, {
      source_kind: sourceKind,
      source_id: sourceId,
      ...(notes === undefined ? {} : { notes }),
    });
    stockLedger.relinkMovement(store, m.id, { sourceKind, sourceId, orderId: m.customer_order_id, notes });
    return m.id;
  });
}

/** 流水和明细按（库存品，订单）分组的键 */
const groupKey = (stockId: number, orderId: number | null) => `${stockId}/${orderId ?? '-'}`;
const lineKey = (l: DeliveryLine) => groupKey(l.stockId, l.orderId);
const lineUnits = (l: DeliveryLine) => quantityUnits(l.quantity);
const sum = (list: number[]) => list.reduce((n, q) => n + q, 0);
function grouped<R, T>(list: readonly R[], keyOf: (row: R) => string, valueOf: (row: R) => T) {
  const map = new Map<string, T[]>();
  for (const row of list) map.set(keyOf(row), [...(map.get(keyOf(row)) || []), valueOf(row)]);
  return map;
}
// 对不上就不动手：流水和单据早就不一致了，不在这里猜哪笔该留、哪笔该走，也不另记新流水
// （新流水没有对应的修订记录，顺序号排在最后，日期落在算过成本的月份时会被当成跨期补登，销货成本算两遍）
function mismatch(d: Delivery): never {
  throw new AppError(
    '送货单 ' +
      d.number +
      ' 名下的出库流水和它的明细对不上（流水被改动过），这次没有改订单。请先撤销这张送货单再改订单，改完按实际重新安排送货。',
    409,
  );
}
/** 这一组要拿走的行：原来的行里去掉留下的（按数量一笔一笔对） */
function removedUnits(original: number[], kept: number[]) {
  const gone = [...original];
  for (const units of kept) {
    const at = gone.indexOf(units);
    if (at >= 0) gone.splice(at, 1);
  }
  return gone;
}
/** 留下的每一行、拿走的每一行，各找一笔数量相同的流水；返回拿走的那几笔 */
function matchMovements(own: Movement[], kept: number[], gone: number[], fail: () => never) {
  const rest = [...own];
  const take = (units: number) => {
    const at = rest.findIndex((m) => m.delta_units === -units);
    return at < 0 ? fail() : rest.splice(at, 1)[0];
  };
  for (const units of kept) take(units);
  return gone.map(take);
}
/**
 * 先全部核对完，再动手：每一组流水的合计应当等于这张单原来这一组明细的数量；有行要拿走的那一组还必须一行一笔。
 * 返回要拿走的流水。
 */
function leavingMovements(d: Delivery, lines: DeliveryLine[], movements: Movement[]) {
  const had = grouped(d.lines, lineKey, lineUnits),
    keep = grouped(lines, lineKey, lineUnits),
    moves = grouped(movements, (m) => groupKey(m.item_id, m.customer_order_id), (m) => m);
  const leaving: Movement[] = [];
  for (const k of new Set([...moves.keys(), ...had.keys()])) {
    const own = moves.get(k) || [],
      kept = keep.get(k) || [],
      original = had.get(k) || [];
    if (sum(own.map((m) => m.delta_units)) !== -sum(original)) mismatch(d);
    const gone = removedUnits(original, kept);
    if (gone.length) leaving.push(...matchMovements(own, kept, gone, () => mismatch(d)));
  }
  return leaving;
}

/**
 * 订单改成只有 lines 这几种产品后，要不再关联这张订单的生产任务（挂着它、产品不在订单里了的；只读挂着它的任务）。
 * 改之前算连带方案（sales-order-cascade.ts 的 planOrderEdit）和改之后真正去掉（detachTasks）用这同一份。
 */
export function tasksToDetach(store: Store, flow: FlowService, orderId: number, lines: readonly { productId: number }[]) {
  return flow
    .list('task', true, undefined, referencingDocuments(store, 'task', 'order_id', [orderId]))
    .filter((t) => t.orderIds.includes(orderId) && !lines.some((l) => l.productId === t.productId));
}

/** 订单里没有这种产品了：生产任务不再关联这张订单。返回有没有改过 */
export function detachTasks(store: Store, flow: FlowService, after: Order) {
  const tasks = tasksToDetach(store, flow, after.id, after.lines);
  for (const task of tasks) {
    replaceFlowDocument(store, task.id, { ...task, orderIds: task.orderIds.filter((id) => id !== after.id) });
    flow.maintenanceReferences(task.id);
  }
  return tasks.length > 0;
}

/** 有这张订单的行的送货单（含已归档的）：改订单删行、换客户时要跟着动的就在这里面 */
export const orderDeliveries = (store: Store, flow: FlowService, orderId: number) =>
  flow
    .list('delivery', true, undefined, referencingDocuments(store, 'delivery', 'order_id', [orderId]))
    .filter((d) => d.lines.some((l) => l.orderId === orderId));

type CustomerChange = { flow: FlowService; after: Order; actor: Actor };
/** 订单换了客户：只有这张订单的行的送货单整张改客户；和别的订单合送的，把这张订单的行拆到新送货单上 */
export function moveDeliveries(store: Store, job: CustomerChange) {
  const { flow, after } = job;
  for (const d of orderDeliveries(store, flow, after.id)) {
    const other = d.lines.filter((l) => l.orderId !== after.id);
    if (other.length) splitDelivery(store, { ...job, d, other });
    else changeCustomer(store, { ...job, d });
  }
}

/**
 * 换了客户的送货单收货信息：待送货的取新客户默认厂区（和保存待送货单同一个做法）；已出库、已取消、已撤销的
 * 留着当时的厂区名、地址、联系人、联系方式，只清厂区编号（货当时送到哪儿，单上记的才是事实；和删厂区同一个做法）
 */
function movedDestination(store: Store, d: Delivery, customerId: number) {
  const destination = { customerId, siteId: d.siteId, ...deliverySites.changeCustomer(d.customerId, customerId) };
  if (d.status === flowStatus.draft) return { ...destination, ...deliveryDestination(store, destination, true) };
  return { ...destination, siteName: d.siteName, address: d.address, contact: d.contact, phone: d.phone };
}

function changeCustomer(store: Store, { flow, after, actor, d }: CustomerChange & { d: Delivery }) {
  replaceFlowDocument(store, d.id, { ...d, ...movedDestination(store, d, after.customerId), customerName: after.customerName });
  flow.maintenanceReferences(d.id);
  audit(store, actor, {
    action: 'change-delivery-customer',
    entity: flowEntity('delivery'),
    id: d.id,
    document: { before: d, after: flow.get(d.id) },
  });
}

/**
 * 拆出来的仍是同一次确认、同一车货：保存时校验会丢掉的经办记录（确认、取消撤销、出库送达，单据结构的
 * lifecycleFields.records）照原单带过来；流水号按状态另算（见下）。更正关系不带：新单不是谁的更正，也没被谁替代
 */
const carried = lifecycleFields.records.filter((k) => k !== 'movements');
/** 原单上有的字段才带（原单上没有的不盖掉新单上的） */
function present<T extends object, K extends keyof T>(source: T, keys: readonly K[]): Partial<Pick<T, K>> {
  const picked: Partial<Pick<T, K>> = {};
  for (const k of keys) if (source[k] !== undefined) picked[k] = source[k];
  return picked;
}

/**
 * 先建新单，再把原单上这张订单的行拿走：已出库的，这几行各自的出库流水整笔改挂到新单上，不重复扣库存。
 * 新单的行是从原单原样搬过来的，不是新增的发货：不按订单剩余可发数量核对（订单可能早由别的送货单发完了）
 */
function splitDelivery(store: Store, job: CustomerChange & { d: Delivery; other: DeliveryLine[] }) {
  const { flow, after, actor, d } = job,
    affected = d.lines.filter((l) => l.orderId === after.id);
  const created = flow.save(
    'delivery',
    {
      ...d, customerId: after.customerId, ...deliverySites.changeCustomer(d.customerId, after.customerId),
      lines: affected, requestId: randomUUID(),
    },
    actor,
    undefined,
    { moved: true },
  );
  const detached = retainDeliveryLines(store, d, job.other, actor, created);
  // 新单据经过待核对单据的校验只剩录入的内容：明细抄下来的快照按原单同一条订单明细的照留（carryOverFlowDocument 的 keepSnapshot），
  // 客户换了，客户名按新客户，收货信息按原单的状态定（movedDestination）
  carryOverFlowDocument(
    store,
    created.id,
    d.status,
    {
      ...created,
      ...movedDestination(store, d, after.customerId),
      customerName: after.customerName,
      ...present(d, carried),
      // 已出库的：拆出去的那几笔出库已经改挂到新单名下。已撤销的：出库和冲销两组流水都留在原单上，
      // 新单名下没有流水，撤销记录里也就不带流水号
      ...(d.status === 'confirmed' ? { movements: detached } : {}),
      ...(d.reversal ? { reversal: { ...d.reversal, movements: [] } } : {}),
    },
    d,
  );
  flow.maintenanceReferences(created.id);
  // 新单最后是什么状态、带着哪几笔流水，在这里记准：保存时那条“新建待核对单据”的审计不记（save 的 moved）
  audit(store, actor, {
    action: 'split-delivery',
    entity: flowEntity('delivery'),
    id: created.id,
    document: { from: { id: d.id, number: d.number }, after: flow.get(created.id), movements: detached },
  });
}
