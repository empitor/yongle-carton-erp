import { randomUUID } from 'node:crypto';
import { AppError, type Actor, type Store } from '../../../core/server/index.js';
import { pageHref } from '../../../core/shared/index.js';
import { salesForFlow } from '../../../sales/server/index.js';
import {
  arrivalSchema, deliverySchema, flowDocHref, flowDocNames, flowEntity, flowInput, productionSchema, recordKinds, recordNames, taskSchema,
  type FlowDocView, type FlowKind,
} from '../../shared/index.js';
import { matchesFlowStatus } from '../../shared/physical-flow.js';
import type { DocumentNames, FlowForAdmin, Managed } from '../sockets/flow-for-admin.js';
import { matchesFlowSaying } from './flow-sayings.js';
import { documentInfoFields, updateDocumentInfo } from '../correction/document-info.js';
import { archiveFlowDocuments } from '../documents/archive.js';
import { documentsByPartyName, documentVersions, referencingDocuments, sourceFileNames } from '../documents/document-lookups.js';
import { FlowService } from '../rules/service.js';

/*
 * 四种单据交给数据管理的记录适配（插座 flowForAdmin 的 recordAdapters，形状见那里）：数据管理页怎么读（补上关联的名称）、搜、存、
 * 只改说明、核对撤销取消、归档，助手 records.* 怎么筛（状态叫法）、读到货记录、补关联客户。数据管理只按适配跑通用的读、筛、存、汇总。
 */

/** 单据的归档、恢复（和页面同一份做法）：数据管理的适配用，出口的 flowActions 也交给测试和脚本 */
export const archiveDocuments = (store: Store, raw: unknown, who: Actor | null | undefined) =>
  archiveFlowDocuments(new FlowService(store), raw, who);

type Adapters = ReturnType<FlowForAdmin['recordAdapters']>;
type Needs = Parameters<FlowForAdmin['recordAdapters']>[0];
type Records = Adapters['records'];
type Specific = ReturnType<Records['deliveries']['specific']>;

/** 去重的编号（空的、没有的不算） */
const unique = <T>(list: (T | null | undefined)[]) => [...new Set(list.filter((v): v is T => v !== null && v !== undefined && v !== ''))];
const named = (records: readonly { id: number; name: string }[]) => new Map(records.map((r) => [r.id, r.name]));
/** 去重的正整数编号 */
const ids = (list: unknown[]) => [...new Set(list.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))];

/**
 * 按编号批量读出单据上要补的名称。单据上记了名字的用记的（核对、确认时写下的），没记的（待入库、待送货还没写）
 * 按现在的档案补，和页面详情同一个取法；订货单号、原件文件名给编辑窗显示单号和文件名，不露内部编号。
 */
function documentNames(store: Store, needs: Needs, docs: readonly FlowDocView[]) {
  const products = unique(docs.map((d) => (d.kind === 'task' || d.kind === 'production') && !d.productName ? d.productId : undefined)),
    customers = unique(docs.map((d) => (d.kind === 'delivery' && !d.customerName ? d.customerId : undefined))),
    suppliers = unique(docs.map((d) => (d.kind === 'arrival' && !d.supplierName ? d.supplierId : undefined))),
    batches = unique(docs.map((d) => (d.kind === 'arrival' ? d.orderBatchId : undefined))),
    sources = unique(docs.map((d) => (d.kind === 'arrival' ? d.sourceId : undefined))),
    lines = unique(docs.flatMap((d) => (d.kind === 'arrival' ? d.lines.map((l) => l.purchaseLineId) : [])));
  return {
    products: named(products.length ? salesForFlow.records(store).products(true, products) : []),
    customers: named(customers.length ? salesForFlow.records(store).customers(true, customers) : []),
    suppliers: needs.supplierNames(store.db, suppliers),
    batches: needs.batchNumbers(store, batches),
    sources: sourceFileNames(store, sources),
    purchaseLines: needs.purchaseLines(store.db, lines),
  };
}
/** 一张单据要补的名称：记了的用记的，没记的取档案；取不到的不写 */
function namesOf(d: FlowDocView, names: ReturnType<typeof documentNames>): DocumentNames {
  const fill = (stored: string | undefined, map: Map<number, string>, id: number) => stored || map.get(id);
  const fields: DocumentNames =
    d.kind === 'task' || d.kind === 'production'
      ? { productName: fill(d.productName, names.products, d.productId) }
      : d.kind === 'delivery'
        ? { customerName: fill(d.customerName, names.customers, d.customerId) }
        : {
            supplierName: fill(d.supplierName, names.suppliers, d.supplierId),
            orderBatchNumber: d.orderBatchId != null ? names.batches.get(d.orderBatchId) : undefined,
            sourceFileName: d.sourceId ? names.sources.get(d.sourceId) : undefined,
            purchaseIds: unique(d.lines.map((l) => (l.purchaseLineId == null ? undefined : names.purchaseLines.get(l.purchaseLineId)?.purchaseId))),
          };
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
}
/** 单据：全部或按编号，补上关联的名称 */
function namedDocuments<K extends FlowKind>(store: Store, needs: Needs, kind: K, includeArchived: boolean, only?: readonly number[]) {
  const docs = new FlowService(store).list(kind, includeArchived, undefined, only);
  const names = documentNames(store, needs, docs);
  return docs.map((d) => ({ ...d, ...namesOf(d, names) }));
}

/**
 * 改单据之前先看能不能改：待核对的单据和生产任务照常改（返回 false）；已生效的到货、送货、完工单只改说明（备注这类）的
 * 走说明编辑（返回 true，批量改备注照常能用），改了明细、日期这类要用更正，整张没发生用撤销；
 * 已撤销、已取消、已被更正替代的不再改。edits 是改了的录入栏目（照原样带回的不算）。
 */
function infoEditOnly(store: Store, kind: FlowKind, id: number, edits: readonly string[], fields: readonly string[]) {
  const doc = new FlowService(store).get(id);
  if (doc.status === 'draft' || kind === 'task') return false;
  if (doc.status !== 'confirmed' || doc.replacedBy) throw new AppError('已撤销、已取消、已被更正替代的单据不能再改。', 409);
  if (edits.every((key) => fields.includes(key))) return true;
  const name = flowDocNames[kind];
  throw new AppError('已生效的' + name + '改数量请用“更正' + name + '”，只改备注这类用“编辑”；这张单整张没发生用撤销。', 409);
}

/** 每种单据的录入结构（flowInput 整理到货单用的那一份只是明细数量可以是 0，栏目和 arrivalSchema 一样） */
const inputSchemas = { arrival: arrivalSchema, task: taskSchema, production: productionSchema, delivery: deliverySchema };
/** 已生效的单据能改的说明栏目（生产任务没有） */
const infoFields: { readonly [K in FlowKind]: readonly string[] } = { ...documentInfoFields, task: [] };
/** 往来单位：到货单按供应商、送货单按客户，按现在的档案名和单据上记的名称找 */
const parties = {
  arrival: {
    byParty: (store: Store, p: { suppliers: Set<number> }) => referencingDocuments(store, 'arrival', 'supplier_id', [...p.suppliers]),
    storedNames: (store: Store, q: string) => documentsByPartyName(store, 'arrival', q),
  },
  delivery: {
    byParty: (store: Store, p: { customers: Set<number> }) => referencingDocuments(store, 'delivery', 'customer_id', [...p.customers]),
    storedNames: (store: Store, q: string) => documentsByPartyName(store, 'delivery', q),
  },
};

/** 数据管理页的一种单据 */
function managedDocument<K extends FlowKind>(needs: Needs, kind: K): Managed<K> {
  return {
    inputSchema: inputSchemas[kind],
    parse: (input) => flowInput(kind, input),
    input: (r) => flowInput(kind, r),
    read: (store, include, only) => namedDocuments(store, needs, kind, include, only),
    // 选中的那几条：单据本身，不补名称
    pick: (store, only) => new FlowService(store).list(kind, true, undefined, only),
    index: (store) => documentVersions(store, kind).map((r) => ({ id: r.id, label: r.number })),
    ...(kind === 'arrival' ? parties.arrival : kind === 'delivery' ? parties.delivery : {}),
    // 新建、改待核对的单据和生产任务走单据保存
    save: (store, how, id, input) => (id ? new FlowService(store).save(kind, input, how.actor, id) : new FlowService(store).save(kind, input, how.actor)),
    info: {
      fields: infoFields[kind],
      only: (store, id, edits) => infoEditOnly(store, kind, id, edits, infoFields[kind]),
      save: (store, id, raw, actor) => updateDocumentInfo(store, id, raw, actor),
    },
    actions: {
      confirm: (store, item, actor) => {
        const flow = new FlowService(store);
        const preview = flow.preview(item.id, actor);
        return flow.confirm(item.id, { previewDigest: preview.previewDigest, requestId: randomUUID(), acknowledged: true }, actor);
      },
      reverse: (store, item, reason, actor) => new FlowService(store).reverse(item.id, { version: item.version, reason, acknowledged: true }, actor),
      cancel: (store, item, reason, actor) => new FlowService(store).cancel(item.id, { version: item.version, reason, acknowledged: true }, actor),
    },
    archive: archiveDocuments,
    // 审计记 flow_<种类>（和单据流转、删除记的一样，单据的修改历史按它查）
    auditEntity: flowEntity(kind),
  };
}

/** 到货记录给助手看的样子（rows 和按编号读的共用） */
function arrivalRows(records: ReturnType<FlowService['arrivalRecords']>) {
  return records.map((r) => ({
    ...r.document,
    ...r,
    receiptRecordId: r.id,
    id: r.flowId,
    kind: 'arrival' as const,
    archived: false,
    lines: r.lines.map((l) => ({ ...l, purchaseLineId: l.lineId })),
  }));
}
/** 单据挂的订单（生产任务自己的；完工单看它的生产任务的） */
function orderIdsOf(d: FlowDocView, tasks: Map<number, readonly number[]>): readonly number[] {
  if (d.kind === 'task') return d.orderIds;
  return d.kind === 'production' ? (tasks.get(Number(d.taskId)) ?? []) : [];
}
/** 完工单的生产任务、送货单的客户（别的单据没有） */
const taskOf = (d: FlowDocView) => (d.kind === 'production' ? d.taskId : undefined);
const customerOf = (d: FlowDocView) => (d.kind === 'delivery' ? d.customerId : undefined);
/**
 * 生产任务、完工、送货、到货单：补好了产品、客户、供应商名的单据，再补上关联的客户编号
 * （送货单的客户、挂的订单的客户，按客户筛选用）。按单据里出现的编号批量读，不全量加载后再找。
 */
function flowRows<K extends FlowKind>(store: Store, needs: Needs, kind: K, archived: boolean, only?: readonly number[]) {
  const docs = namedDocuments(store, needs, kind, archived, only);
  const tasks = new Map(new FlowService(store).list('task', true, undefined, ids(docs.map(taskOf))).map((t) => [t.id, t.orderIds]));
  const orders = new Map(salesForFlow.records(store).ordersByIds(ids(docs.flatMap((d) => [...orderIdsOf(d, tasks)])), true).map((o) => [o.id, o.customerId]));
  return docs.map((d) => ({
    ...d,
    customerIds: [...new Set([customerOf(d), ...orderIdsOf(d, tasks).map((id) => orders.get(id))].filter(Boolean))],
  }));
}

/** 状态：界面叫法（和列表的状态筛选同一个比法）；人说的旧叫法（已确认收货、已冲销这类）按存的状态认（flow-sayings.ts），界面上不再显示这些词 */
type StatusRow = Parameters<typeof matchesFlowStatus>[0] & Parameters<typeof matchesFlowSaying>[0];
const flowStatus = (kind: FlowKind) => (r: StatusRow, f: { status?: string }, base: Specific): Specific =>
  f.status ? { ...base, status: base.status || (matchesFlowSaying(r, kind, f.status) ?? matchesFlowStatus(r, kind, f.status)) } : base;
/** 新建或改一条（人确认过的助手卡片）；新的完工单只走登记完工那一个入口（不挂任务的写 untasked），这里只改已有的完工单 */
const flowSave = (kind: FlowKind): Records['deliveries']['save'] => (store, id, input, actor) => {
  if (kind === 'production' && !id) throw new AppError('登记完工用 flow.propose_production_completion，不挂生产任务的写在 untasked 里。');
  // 生产任务保存即下达（服务端），和页面上“安排生产”一样
  return new FlowService(store).save(kind, input, actor, id);
};
/** 保存后是待入库（到货、完工）：核对入库时才加库存 */
const STOCK_IN_LATER = '保存后是待入库，核对入库时才加库存。';

/** 助手 records.* 的四种单据 */
const assistantRecords = (needs: Needs): Records => ({
  arrivals: {
    name: '到货',
    record: 'arrival',
    page: pageHref('warehouse', { arrivals: true }),
    // 到货记录里没有已归档的到货单：按编号读、要读已归档的（比如恢复）按单据读
    rows: (store, archived, only) => {
      if (!only) return arrivalRows(new FlowService(store).arrivalRecords());
      const rows = arrivalRows(new FlowService(store).arrivalRecords({}, { flowIds: only })),
        listed = new Set(rows.map((r) => r.id)),
        missing = only.filter((n) => !listed.has(n));
      return archived && missing.length ? [...rows, ...flowRows(store, needs, 'arrival', true, missing)] : rows;
    },
    link: (row) => flowDocHref('arrival', Number(row.id), row.archived),
    specific: flowStatus('arrival'),
    dependencies: {
      supplierId: 'suppliers',
      lines: 'purchases中的真实明细关联与raw_inventory/新纸板库存品',
      'lines.priceBasis':
        '挂了采购明细的计价方式、单价都不用填，跟采购明细走；没挂的用户说“X元每平方米”是 area，“X元每张”是 quantity，没说就不填（留空等人补），不猜',
    },
    save: flowSave('arrival'),
    managedUpdate: true,
    warnings: [STOCK_IN_LATER],
  },
  production_tasks: {
    name: '生产任务',
    record: 'task',
    page: pageHref('production'),
    rows: (store, archived, only) => flowRows(store, needs, 'task', archived, only),
    link: (row) => flowDocHref('task', Number(row.id), row.archived),
    specific: flowStatus('task'),
    save: flowSave('task'),
    managedUpdate: true,
    warnings: ['保存后直接下达，不动库存。'],
  },
  production_records: {
    name: '完工记录',
    record: 'production',
    page: pageHref('production', { view: 'production' }),
    rows: (store, archived, only) => flowRows(store, needs, 'production', archived, only),
    link: (row) => flowDocHref('production', Number(row.id), row.archived),
    specific: flowStatus('production'),
    dependencies: {
      finishedStockId:
        '可以不传：保存时按产品对应成品库存（一个产品只有一个，没有就新建、已归档的自动恢复）；传了必须是这个产品的那一个',
      materials:
        '实际原料库存ID、领料与退料数量；先查询raw_inventory余额并按用户明确分配规则计算，不能猜数量',
      taskId: '已下达且产品一致的production_tasks',
    },
    save: flowSave('production'),
    managedUpdate: true,
    warnings: [STOCK_IN_LATER],
  },
  deliveries: {
    name: '送货',
    record: 'delivery',
    page: pageHref('warehouse', { kind: 'finished', deliveries: true }),
    rows: (store, archived, only) => flowRows(store, needs, 'delivery', archived, only),
    link: (row) => flowDocHref('delivery', Number(row.id), row.archived),
    specific: flowStatus('delivery'),
    dependencies: { lines: '同一客户真实orders明细与对应finished_inventory' },
    save: flowSave('delivery'),
    managedUpdate: true,
    warnings: ['保存后是待送货，不扣库存；导出送货单或核对出库时才扣。'],
  },
});

/** 插座 flowForAdmin 的 recordAdapters：needs 是数据管理给的（供应商名、订货单号、采购明细归采购库存） */
const flowRecordAdapters: FlowForAdmin['recordAdapters'] = (needs) => ({
  managed: {
    arrival: managedDocument(needs, 'arrival'),
    task: managedDocument(needs, 'task'),
    production: managedDocument(needs, 'production'),
    delivery: managedDocument(needs, 'delivery'),
  },
  records: assistantRecords(needs),
});

/** 流水来源单据上的客户（送货单）、供应商（到货单），按单据编号（含归档的） */
const documentParties: FlowForAdmin['documentParties'] = (store, only) =>
  new Map(
    new FlowService(store)
      .list(undefined, true, undefined, only)
      .map((d) => [d.id, { customerId: d.kind === 'delivery' ? d.customerId : undefined, supplierId: d.kind === 'arrival' ? d.supplierId : undefined }]),
  );

/** 插座 flowForAdmin 的值（server/index.ts 交出）：记录适配、流水来源单据上的客户和供应商、全站记录种类和中文名 */
export const forAdmin: FlowForAdmin = { recordAdapters: flowRecordAdapters, documentParties, recordKinds, recordNames };
