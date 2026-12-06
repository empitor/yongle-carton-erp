import { Router, type Request } from 'express';
import { z } from 'zod';
import { AppError, includeArchivedFor, includeArchivedForRecord, notFound, pageRows, requirePermission, route, storedData } from '../../core/server/index.js';
import { pagingSchema } from '../../core/shared/index.js';
import type { Actor, RequestAuth, Store } from '../../core/server/index.js';
import { archivedQuerySchema, operationsSharedForAdmin, matchesPurchase, movementFilterSchema, operationsListQuerySchema, orderBatchDraftSchema, purchaseFilterSchema, summarizeMovements, type MovementFilters, type MovementSummary, type MovementView, type OperationsApi } from '../shared/index.js';
import { salesSharedForOperations, recordStatusActions, type ListResult } from '../../sales/shared/index.js';
import { OrderBatchService } from './batches/batches.js';
import { stockIdsOfParty } from './ledger/party-links.js';
import { OperationsService } from './service.js';

/*
 * 采购库存的接口（挂在 /api 下，接口表 modules/operations/shared/operations-api.ts）。
 * 写接口的页面凭证由装配层统一校验；订货单的读接口也检查页面凭证。
 */

/** 地址里的流水编号（uuid）最多多长 */
const MOVEMENT_ID_MAX_LENGTH = 150;
/** 路径参数里的采购单、库存品、订货单、产品编号 */
const recordId = (raw: string) => z.coerce.number().int().positive().parse(raw);
/** 地址上的查询参数（express 给的总是对象）：withMetrics 只认 '1'（定回答的形状，写在接口表的键里），别的项各按自己的规则校验 */
const withMetrics = (query: unknown) => z.record(z.string(), z.unknown()).parse(query).withMetrics === '1';
const created = { status: 201 };

type Routes = {
  on: ReturnType<typeof route<OperationsApi>>;
  store: Store;
  service: OperationsService;
  /** 认人：没有账号体系时拒绝；每次都查页面凭证（订货单的读接口也要，写接口装配层已经查过一次） */
  actor: (req: Request) => Actor | null;
  /** 列表带不带已归档的：全站同一个判断（modules/core/server/http/permissions.ts） */
  include: (req: Request, archived: unknown) => boolean;
  /** 按编号读一条带不带已归档的：和已归档列表同一条线（includeArchivedForRecord） */
  includeForRecord: (req: Request) => boolean;
};

/**
 * 供应商列表：archived=1 只看已归档；withMetrics=1 时回 { rows, totalRecords, metrics: null }，否则回数组（下拉用）。
 * 关键字两种形状都和供应商页同一套（matchesOperationalRecord）。
 * 和库存品同一套筛选参数，供应商上没有的那几项（种类、所属供应商、状态、数量）按“没有”比：带了就筛不出来。
 */
function supplierList({ service, include }: Routes, query: unknown, req: Request) {
  const q = operationsListQuerySchema.parse(query),
    metrics = withMetrics(query);
  const scoped = service.suppliers(include(req, q.archived)).filter((r) => (q.archived !== '1' || r.archived) && !q.kind);
  const rows = scoped.filter(
    (r) =>
      salesSharedForOperations.matchesOperationalRecord(r, q.q) &&
      !q.supplierId &&
      !q.status &&
      q.zero !== '1' &&
      (!q.history || (q.history === 'with') === r.hasPurchases),
  );
  return metrics ? { rows, totalRecords: scoped.length, metrics: null } : rows;
}

/**
 * 库存品列表：archived=1 只看已归档；withMetrics=1 时带统计（原材料、成品分开）。关键字和库存页同一套（matchesOperationalRecord）。
 * 库存品上没有的状态、采购历史按“没有”比：带了 status 筛不出来，带 history=with 一条也没有。
 */
function stockList({ store, service, include }: Routes, query: unknown, req: Request) {
  const q = operationsListQuerySchema.parse(query),
    metrics = withMetrics(query);
  const scoped = service.views.items(include(req, q.archived)).filter((r) => (q.archived !== '1' || r.archived) && (!q.kind || r.kind === q.kind));
  // 库存品按供应商、客户筛：原材料看从这个供应商采购过的，成品看这个客户订过的产品
  const linked = stockIdsOfParty(store, q);
  const rows = scoped.filter(
    (r) =>
      salesSharedForOperations.matchesOperationalRecord(r, q.q) &&
      (!linked || linked.has(r.id)) &&
      !q.status &&
      (q.zero !== '1' || r.balanceUnits === 0) &&
      (!q.history || q.history === 'without'),
  );
  if (!metrics) return rows;
  return { rows, totalRecords: scoped.length, metrics: { raw: operationsSharedForAdmin.inventoryMetrics(rows, 'raw'), finished: operationsSharedForAdmin.inventoryMetrics(rows, 'finished') } };
}

/**
 * 采购单列表：archived=1 只看已归档；withMetrics=1 时分页并带统计。
 * 筛选、排序、统计和供应商下拉都按轻量行算（不解析明细内容、不读到货单），只把要回的那几张整张组装。
 */
function purchaseList({ service, include }: Routes, query: unknown, req: Request) {
  const filter = purchaseFilterSchema.parse(query),
    { archived } = archivedQuerySchema.parse(query),
    scope = include(req, archived);
  // 这一页组装时碰上新的明细读不出来的采购单，按新名单整页重查（core 的 storedData.readablePage；已知的轻量行里不列）
  return storedData.readablePage(() => service.views.skippedPurchases(), () => {
    const scoped = service.views.purchaseListRows(scope, !!filter.q).filter((r) => archived !== '1' || r.archived),
      rows = scoped.filter((r) => matchesPurchase(r, filter));
    if (!withMetrics(query)) return service.views.purchasePage(scope, rows.map((r) => r.id));
    const page = pageRows(rows, query, (row) => row.expectedDate);
    return {
      ...page,
      rows: service.views.purchasePage(scope, page.rows.map((r) => r.id)),
      totalRecords: scoped.length,
      metrics: operationsSharedForAdmin.purchaseMetrics(rows),
      // 分页后当前页不含全部供应商，筛选下拉要用完整范围。
      suppliers: [...new Map(scoped.map((r) => [r.supplierId, { id: r.supplierId, name: r.supplierName }])).values()],
    };
  });
}

/** 采购单 */
function purchaseRoutes(routes: Routes) {
  const { on, service, actor, includeForRecord } = routes;
  on('GET /purchases', ({ query, req }) => purchaseList(routes, query, req));
  on('POST /purchases', ({ body, req }) => service.savePurchase(body, actor(req)), created);
  // 整张保存不改状态；改成待到货、退回待订货、取消（要原因）、恢复各是一个动作（changePurchaseStatus）
  on('PUT /purchases/:id', ({ param, body, req }) => service.savePurchase(body, actor(req), recordId(param('id')), { keepStatus: true }));
  for (const action of recordStatusActions)
    on(`POST /purchases/:id/${action}`, ({ param, body, req }) => service.changePurchaseStatus(recordId(param('id')), action, body, actor(req)));
  on('GET /purchases/:id', ({ param, req }) =>
    service.views.purchases(includeForRecord(req), recordId(param('id'))).at(0) ?? notFound('采购单不存在'),
  );
}

/** 库存品：列表、保存、手工出入库、按产品查成品库存、打开一个 */
function itemRoutes(routes: Routes) {
  const { on, service, actor } = routes;
  on('GET /warehouse/items', ({ query, req }) => stockList(routes, query, req));
  on('POST /warehouse/items', ({ body, req }) => service.saveItem(body, actor(req)), created);
  on('PUT /warehouse/items/:id', ({ param, body, req }) => service.saveItem(body, actor(req), recordId(param('id'))));
  on('POST /warehouse/items/:id/move', ({ param, body, req }) => service.move(recordId(param('id')), body, actor(req)));
  // 这个产品的成品库存（一个产品只有一个，归档的也算），没有是 null。新建成品库存的窗口选了产品就查，先说清楚已经有了
  on('GET /warehouse/product-stock/:id', ({ param }) => service.productStock(recordId(param('id'))));
  // 打开一个库存品（归档的也能看）：#warehouse?record= 用，撞上已有库存品时“打开它”就到这里。
  // 带上 used（有出入库记录或被单据、采购明细引用）：编辑窗里用过的成品把产品显示成只读
  on('GET /warehouse/items/:id', ({ param }) => {
    const row = service.views.items(true, recordId(param('id'))).at(0) ?? notFound('库存品不存在');
    return { ...row, used: !!service.views.usage(row.id) };
  });
}

/** 订货批次：发给供应商的一份订货单（一张或几张采购单），到货按批次登记 */
function batchRoutes({ on, store, service, actor }: Routes) {
  const batches = new OrderBatchService(store);
  on('POST /order-batches/draft', ({ body, req }) => batches.draft(orderBatchDraftSchema.parse(body).purchaseIds, actor(req)));
  on('GET /order-batches', ({ req }) => {
    actor(req);
    return service.views.openBatches();
  });
  on('GET /order-batches/by-purchase/:id', ({ param, req }) => {
    actor(req);
    return service.views.batchOfPurchase(recordId(param('id')));
  });
  on('POST /order-batches/for-purchase/:id', ({ param, req }) => service.ensureBatchFor(recordId(param('id')), actor(req)));
  on('GET /order-batches/:id', ({ param, req }) => {
    actor(req);
    return service.views.batch(recordId(param('id')));
  });
  on('PUT /order-batches/:id/schedule', ({ param, body, req }) => service.saveBatchSchedule(recordId(param('id')), body, actor(req)));
}

/** 流水列表的分页：只有页码和页大小，没有排序（流水只按业务日期倒序） */
const movementPaging = pagingSchema.omit({ sort: true });

/** 带统计的流水：给了页码只组装这一页（统计只取库存品和数量变化），没给就是全部 */
function movementListing(service: OperationsService, q: MovementFilters, query: unknown) {
  const paging = movementPaging.parse(query);
  if (!paging.page) {
    const rows = service.views.movements(q);
    return { totals: rows, listing: { rows, filteredRecords: rows.length } };
  }
  const result = service.views.movementPage(q, paging.page, paging.pageSize);
  return {
    totals: result.totals,
    listing: { rows: result.rows, filteredRecords: result.totals.length, page: result.page, pageSize: paging.pageSize },
  };
}

/**
 * 库存流水列表：withMetrics=1 时带统计，带页码就分页。流水只按业务日期倒序，不收排序参数。
 */
function movementList(service: OperationsService, query: unknown) {
  const q = movementFilterSchema.parse(query);
  if (!withMetrics(query)) return service.views.movements(q);
  const { totals, listing } = movementListing(service, q, query);
  // 关键词还要带上“有匹配流水”（不限日期）的库存品；没有日期条件时就是上面这批流水的库存品。
  const related = !q.q
    ? new Set<number>()
    : !q.start && !q.end
      ? new Set(totals.map((r) => r.item_id))
      : service.movementItemIds({ ...q, start: undefined, end: undefined });
  const items = service.views
    .items(true)
    .filter(
      (i) =>
        (!q.kind || i.kind === q.kind) &&
        (!q.itemId || i.id === q.itemId) &&
        (!q.q || salesSharedForOperations.matchesOperationalRecord(i, q.q) || related.has(i.id)),
    );
  return { ...listing, totalRecords: service.movementCount(), metrics: summarizeMovements(totals, items) } satisfies ListResult<MovementView, MovementSummary>;
}

export function operationsRouter(store: Store, auth?: RequestAuth) {
  const router = Router();
  const routes: Routes = {
    on: route<OperationsApi>(router),
    store,
    service: new OperationsService(store),
    actor: (req) => {
      if (!auth) throw new AppError('请登录并刷新页面凭证。', 403);
      auth.requireCsrf(req);
      return auth.actor(req);
    },
    include: (req, archived) => includeArchivedFor(auth?.actor(req), archived),
    includeForRecord: (req) => includeArchivedForRecord(auth?.actor(req)),
  };
  // 登记到货（地址挂在订货单下面，唯一入口 registerArrival）；页面凭证由装配层对所有写接口统一检查
  // 登记的是到货单：校验没过时报错按到货单的栏目叫法说（实到数量、供应商送货单号，server/http-errors.ts）；是中间件不是地址
  router.use('/order-batches/:id/receive', (_req, res, next) => {
    res.locals.fieldRecord = 'arrival';
    next();
  });
  routes.on('POST /order-batches/:id/receive', ({ param, body, req }) => {
    if (!auth) throw new AppError('此业务需要登录身份验证。', 403);
    return routes.service.registerArrival({ batchId: recordId(param('id')) }, body, requirePermission(auth.actor(req), 'business:edit'));
  });
  routes.on('GET /suppliers', ({ query, req }) => supplierList(routes, query, req));
  // 供应商详情的采购单：打开详情时按这一家读（已归档的供应商、采购单也读得到，和按编号读一条同一条线）
  routes.on('GET /suppliers/:id/purchases', ({ param, req }) => {
    const id = recordId(param('id')),
      include = routes.includeForRecord(req);
    if (routes.service.supplierName(id, include) === undefined) notFound('供应商不存在');
    return routes.service.supplierPurchases(id, include);
  });
  routes.on('POST /suppliers', ({ body, req }) => routes.service.saveSupplier(body, routes.actor(req)), created);
  routes.on('PUT /suppliers/:id', ({ param, body, req }) => routes.service.saveSupplier(body, routes.actor(req), recordId(param('id'))));
  purchaseRoutes(routes);
  itemRoutes(routes);
  batchRoutes(routes);
  routes.on('GET /warehouse/movements', ({ query }) => movementList(routes.service, query));
  routes.on('GET /warehouse/movements/:id/revisions', ({ param }) =>
    routes.service.movementRevisions(z.string().min(1).max(MOVEMENT_ID_MAX_LENGTH).parse(param('id'))),
  );
  return router;
}
