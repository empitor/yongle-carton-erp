import { AppError, toolKit, type Store } from '../../../core/server/index.js';
import { pageHref, quantityString } from '../../../core/shared/index.js';
import { normalizeDimensionUnit, recordStatusActions, salesDimensions, type RecordStatusAction } from '../../../sales/shared/index.js';
import { salesForOperations } from '../../../sales/server/index.js';
import {
  flowEntityPrefix, matchesPurchase, operationsSharedForAdmin, pendingPurchase, purchaseBusinessStatuses, purchaseDisplay, purchaseSchema,
  purchaseStatusRules, stockItemSchema, stockKind, summarizeMovements, sumMoney, supplierSchema,
  type PurchaseView,
} from '../../shared/index.js';
import type { OperationsForAdmin } from '../sockets/operations-for-admin.js';
import { OperationsService } from '../service.js';
import { batchNumbers, namedVersions, numberedVersions, movementScope, stockDigestRows } from '../ledger/lookups.js';
import { purchaseIdsBySupplierName, purchaseLines, relatedPurchaseIds, suppliersOfPurchaseLines } from '../ledger/read-purchases.js';
import { supplierNames } from '../ledger/read-parties.js';
import { stockIdsOfParty } from '../ledger/party-links.js';

/*
 * 供应商、采购单、库存品和流水交给数据管理的记录适配（插座 operationsForAdmin 的 recordAdapters，形状见那里）：数据管理页怎么读、搜、存、
 * 换算尺寸，助手 records.* 怎么筛、改采购单状态、补全、汇总，流水补上产品、客户、供应商编号。数据管理只按适配跑通用的读、筛、存、汇总。
 * 助手的 'records.propose_save'（人确认过的卡片）存供应商、采购单、库存品和改采购单状态，调的就是这里 records 的 save、status：
 * 和页面同一个 saveSupplier、savePurchase、saveItem、changePurchaseStatus。
 */

type Adapters = ReturnType<OperationsForAdmin['recordAdapters']>;
type Needs = Parameters<OperationsForAdmin['recordAdapters']>[0];
type Kind = (typeof stockKind.values)[number];
type Filters = Parameters<NonNullable<Adapters['records']['movements']['metrics']>>[1]['filters'];

const stock = (store: Store) => new OperationsService(store).views;
const entries = (store: Store) => new OperationsService(store);
const named = (found: readonly { id: number; name: string }[]) => found.map((r) => ({ id: r.id, label: r.name }));
/** 去重的正整数编号 */
const ids = (list: unknown[]) => [...new Set(list.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))];

/** 采购单状态的页面叫法（参数说明和写错时的报错都列这几种） */
const purchaseStatusLabels = purchaseDisplay.purchaseStatusOptions.map(([, label]) => label);
/** 采购单的状态：页面叫法（待到货、已到齐……）或采购单视图的状态值（已订货、全部到货……）换成状态值，都不是返回 undefined */
const purchaseStatusValue = (status: string) =>
  purchaseDisplay.purchaseStatusOptions.find(([value, label]) => value === status || label === status)?.[0];
/**
 * 从 from 改成 to 是哪个采购单状态动作（按单头的状态 baseStatus）；不是这四个动作之一返回 null。
 * 恢复时已经到过货的回到已订货，没到过的回到待订货（服务端定），两个都算恢复
 */
function purchaseStatusAction(from: string, to: string): RecordStatusAction | null {
  for (const action of recordStatusActions) {
    const rule = purchaseStatusRules[action];
    const target = action === 'reinstate' ? ['待订货', '已订货'] : [rule.to];
    if (rule.from.includes(from) && target.includes(to)) return action;
  }
  return null;
}

/** 采购单没到的数量，按单位合计（不算已取消的） */
function outstandingQuantities(rows: readonly PurchaseView[]) {
  const groups = new Map<string, bigint>();
  for (const row of rows.filter((r) => r.status !== '已取消'))
    for (const line of row.lines) {
      const remaining = BigInt(line.remainingUnits);
      groups.set(line.unit, (groups.get(line.unit) || 0n) + remaining);
    }
  // 合计可能超出 Number 能精确表示的范围，按 bigint 写成文字
  return [...groups].map(([unit, value]) => ({ unit, quantity: quantityString(value) }));
}
function purchaseSummary(rows: readonly PurchaseView[]) {
  const priced = rows.filter((r) => r.status !== '已取消');
  return {
    ...operationsSharedForAdmin.purchaseMetrics([...rows]),
    receivedAmount: sumMoney(rows.map((r) => r.receivedAmount)),
    byArrivalProgress: toolKit.countBy(rows, (r) => r.arrivalProgress),
    amount: sumMoney(priced.filter((r) => r.totalAmount !== null).map((r) => r.totalAmount)),
    unpriced: priced.filter((r) => r.totalAmount === null).length,
    outstanding: outstandingQuantities(rows),
  };
}

/** 流水：补上产品、客户、供应商编号（筛选用）；库存品、订单、采购明细、来源单据只读流水用到的那几条 */
function movementRows(store: Store, needs: Needs, movements = stock(store).movements()) {
  const items = new Map(stock(store).items(true, ids(movements.map((r) => r.item_id))).map((i) => [i.id, i]));
  const orders = new Map(salesForOperations.records(store).ordersByIds(ids(movements.map((r) => r.customer_order_id)), true).map((o) => [o.id, o]));
  const lineSuppliers = suppliersOfPurchaseLines(store.db, ids(movements.map((r) => r.purchase_line_id)));
  const fromFlowDocument = (r: (typeof movements)[number]) => String(r.source_kind).startsWith(flowEntityPrefix); // 流水的单据来源是 flow_<种类>
  const documents = needs.documentParties(store, ids(movements.filter(fromFlowDocument).map((r) => r.source_id)));
  return movements.map((r) => {
    const fromFlow = fromFlowDocument(r) ? documents.get(Number(r.source_id)) : undefined;
    return {
      ...r,
      productId: items.get(Number(r.item_id))?.productId,
      customerId: orders.get(Number(r.customer_order_id))?.customerId || fromFlow?.customerId,
      supplierId: lineSuppliers.get(Number(r.purchase_line_id)) || fromFlow?.supplierId,
    };
  });
}
type MovementRow = ReturnType<typeof movementRows>[number];
/** 流水按库存品汇总；库存品按同样的筛选条件挑（按名称规格找的，流水里出现过的也算） */
function movementSummary(store: Store, rows: readonly MovementRow[], f: Filters, page: { offset: number; limit: number }) {
  const seen = new Set(rows.map((r) => Number(r.item_id)));
  const items = stock(store).items(true).filter(
    (i) =>
      (!f.kind || i.kind === f.kind) &&
      (!f.stockId || i.id === f.stockId) &&
      (!f.productId || i.productId === f.productId) &&
      (!f.q || [i.name, i.specification, i.material, i.flute].join(' ').toLowerCase().includes(f.q.toLowerCase()) || seen.has(i.id)) &&
      ((!f.customerId && !f.supplierId) || seen.has(i.id)),
  );
  const all = summarizeMovements([...rows], items);
  return {
    totalGroups: all.length,
    groups: all.slice(page.offset, page.offset + page.limit),
    hasMore: page.offset + page.limit < all.length,
    balanceDefinition: '入出数量受筛选影响；currentQuantity为实时余额，不受日期筛选影响',
  };
}

/** 数据管理页的供应商、采购单、库存品 */
const managed: Adapters['managed'] = {
  suppliers: {
    inputSchema: supplierSchema,
    parse: (input) => supplierSchema.parse(input),
    input: (r) => supplierSchema.parse(r),
    index: (store) => named(namedVersions(store, 'suppliers')),
    save: (store, how, id, input) => entries(store).saveSupplier(input, how.actor, id),
  },
  purchases: {
    inputSchema: purchaseSchema,
    parse: (input) => purchaseSchema.parse(input),
    // 采购单的状态取它自己定的那个（baseStatus），不是按到货派生的
    input: (r) => purchaseSchema.parse({ ...r, status: r.baseStatus }),
    index: (store) => numberedVersions(store, 'purchases').map((r) => ({ id: r.id, label: r.number })),
    byParty: (store, p) => [...p.suppliers].flatMap((supplierId) => relatedPurchaseIds(store.db, { orderIds: [], supplierId })),
    // 采购单上存的供应商名（供应商改名后旧名也找得到）
    storedNames: (store, q) => purchaseIdsBySupplierName(store.db, q),
    party: { of: (r) => r.supplierId, names: (store, list) => supplierNames(store.db, list) },
    save: (store, how, id, input) => entries(store).savePurchase(input, how.actor, id),
  },
  stock_items: {
    inputSchema: stockItemSchema,
    parse: (input) => stockItemSchema.parse(input),
    input: (r) => stockItemSchema.parse(r),
    /**
     * 列表上补 usage：有出入库流水是 moved，被采购明细或单据引用是 referenced，没用过是 null。
     * 和保存库存品时拦截用的同一个判断（views.usages）；用过的库存品不让改种类、不让改成品关联的产品，编辑窗据此做成只读
     */
    shown: (store, found) => {
      const usage = stock(store).usages(found.map((r) => r.id));
      return found.map((r) => ({ ...r, usage: usage.get(r.id) ?? null }));
    },
    index: (store) => named(namedVersions(store, 'stock_items')),
    // 成品库存按所属产品的客户
    byParty: (store, p, all) => {
      const items = stockDigestRows(store.db, all, []).filter((s) => s.product_id !== null);
      const owners = salesForOperations.productOwners(store, items.map((s) => Number(s.product_id)));
      const owned = new Set([...owners].flatMap(([id, owner]) => (owner !== null && p.customers.has(owner) ? [id] : [])));
      return items.filter((s) => owned.has(Number(s.product_id))).map((s) => s.id);
    },
    save: (store, how, id, input) => entries(store).saveItem(input, how.actor, id),
    dimensions: { unit: normalizeDimensionUnit, convert: salesDimensions.convertDimension },
  },
};

/** 原材料、成品库存：库存品按种类分开，按往来单位筛和库存列表同一套 */
const inventory = (name: string, kind: Kind): Adapters['records']['raw_inventory'] => ({
  name,
  record: 'stock_items',
  stockKind: kind,
  page: pageHref('warehouse', { kind }),
  rows: (store, archived, only) => stock(store).items(archived, only).filter((i) => i.kind === kind),
  link: (row) => pageHref('warehouse', { kind, record: Number(row.id), archived: row.archived }),
  partyIds: (store, f) => stockIdsOfParty(store, f),
  save: (store, id, input, actor) => entries(store).saveItem({ ...input, kind }, actor, id),
  candidate: (merged) => ({ ...merged, kind }),
  metrics: (rows) => operationsSharedForAdmin.inventoryMetrics([...rows], kind),
});

/** 助手 records.* 的供应商、采购单、库存品、流水 */
const assistantRecords = (needs: Needs): Adapters['records'] => ({
  suppliers: {
    name: '供应商',
    record: 'suppliers',
    // 供应商页不从地址打开，按名称搜
    link: (row) => pageHref('suppliers', { q: String(row.name), archived: row.archived }),
    save: (store, id, input, actor) => entries(store).saveSupplier(input, actor, id),
  },
  purchases: {
    name: '采购单',
    record: 'purchases',
    link: (row) => pageHref('purchases', { record: Number(row.id), archived: row.archived }),
    // 状态和采购单页面的筛选同一个比法（matchesPurchase），“待到货”只算已订货、还没到货的；待办是还没到齐的
    specific: (r, f) => {
      const status = f.status ? purchaseStatusValue(f.status) : undefined;
      return { status: !!status && matchesPurchase(r, { status }), pending: pendingPurchase(r), inView: null };
    },
    statuses: purchaseStatusLabels,
    dependencies: {
      customerOrderId: '用户没说关联哪张客户订单就不填，当备货，不追问',
      'lines.priceBasis': '必填：用户说“X元每平方米”是 area，“X元每张”是 quantity；没说按什么计价先问，不猜。单价原样写，面积和金额由服务算',
      'lines.stockItemId': '原料还没有库存品就留空，到货入库时由服务建，不用问',
      'lines.height': '纸板只有长和宽，高度传 null，不拿厚度或别的数字凑',
    },
    checkStatus: (status) => {
      if (!purchaseStatusValue(status))
        throw new AppError('采购单状态没有“' + status + '”。可用的状态：' + purchaseStatusLabels.join('、') + '；按到货进度筛选请用 arrivalProgress。');
    },
    // 改状态调状态动作（stock-entries.ts 的 changePurchaseStatus），和采购单详情的按钮同一个服务；比的是基础状态
    status: {
      current: (store, id) => {
        const purchase = stock(store).purchases(true, id)[0];
        return purchase && { from: purchase.baseStatus, version: purchase.version };
      },
      change: (from, to) => {
        const action = purchaseStatusAction(from, to);
        return action && ((store, id, raw, actor) => entries(store).changePurchaseStatus(id, action, raw, actor));
      },
    },
    save: (store, id, input, actor) => entries(store).savePurchase(input, actor, id),
    // 到货状态由明细派生；编辑备注不能把“部分到货”误送入只接受基础状态的表单契约
    candidate: (merged, patch, before) => (before && !Object.hasOwn(patch, 'status') ? { ...merged, status: before.baseStatus } : merged),
    metrics: (rows) => purchaseSummary(rows),
  },
  raw_inventory: inventory('原材料库存', stockKind.raw),
  finished_inventory: inventory('成品库存', stockKind.finished),
  movements: {
    name: '流水',
    record: 'movements',
    page: pageHref('warehouse', { flow: true }),
    rows: (store) => movementRows(store, needs),
    // 一笔流水：按它的库存品和日期圈出那几笔，不读全部流水
    row: (store, id) => {
      const scope = movementScope(store, id);
      return scope ? movementRows(store, needs, stock(store).movements(scope)).find((r) => r.id === id) : undefined;
    },
    link: () => pageHref('warehouse', { flow: true }),
    metrics: (rows, at) => movementSummary(at.store, rows, at.filters, at.page),
  },
});

/** 插座 operationsForAdmin 的 recordAdapters：needs 是数据管理给的（流水的来源单据归单据流转） */
const operationsRecordAdapters: OperationsForAdmin['recordAdapters'] = (needs) => ({
  managed,
  records: assistantRecords(needs),
  filters: {
    businessStatuses: purchaseBusinessStatuses,
    arrivalProgresses: purchaseDisplay.arrivalProgresses,
    stockKinds: stockKind.values,
    movementDirections: operationsSharedForAdmin.movementDirections,
  },
});

/**
 * 插座 operationsForAdmin 的值（server/index.ts 交出）：记录适配，和数据管理转交别家适配的金额合计、供应商名、采购明细、订货单号
 */
export const forAdmin: OperationsForAdmin = { recordAdapters: operationsRecordAdapters, sumMoney, supplierNames, purchaseLines, batchNumbers };
