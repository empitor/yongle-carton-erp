import { rows } from '../schema/rows.js';
import { flowKinds } from '../shared/index.js';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { type Actor, type RequestAuth, type Store } from '../../core/server/index.js';
import { AppError, includeArchivedFor, one, pageRows, requirePermission, route } from '../../core/server/index.js';
import { arrivalRecordsQuerySchema, flowLists, flowSaveRequestSchema, flowUndoActions, returnsQuerySchema, stockBatchesQuerySchema, type FlowApi, type FlowDocView } from '../shared/index.js';
import { FlowService } from './rules/service.js';
import { WarehouseDaily } from './daily.js';
import { ManualProductionCompletion } from './production/production-completion.js';
import { PurchaseReturns } from './arrival/returns.js';
import { archiveFlowDocuments } from './documents/archive.js';
import { datedIds, openIds, tabCount, withPurchaseRefs } from './documents/list-ids.js';
import { updateDocumentInfo } from './correction/document-info.js';
import { correctDocument, planCorrection } from './correction/correction.js';

/*
 * 单据流转的接口（挂在 /api/flow 下，接口表 modules/flow/shared/flow-api.ts）：只取参数、认人、调服务；查询参数和正文由服务（或这里）先用 zod 校验。
 * 页面凭证由装配层对写接口统一检查。看送货单原件回的是文件，不在接口表里，照旧用 express 注册。
 */

/** 认人：改数据的要 business:edit，只看的登录就行 */
type Who = { editor(req: Request, write?: boolean): Actor; viewer(req: Request): Actor };
type FlowRoutes = { on: ReturnType<typeof route<FlowApi>>; store: Store; service: FlowService; who: Who };

/** 送货单原件的格式对应的文件类型（别的按二进制下载） */
const SOURCE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  pdf: 'application/pdf',
};

/** 路径参数里的单据、库存品、退货单编号 */
const recordId = (raw: string) => z.coerce.number().int().positive().parse(raw);

function requester(auth: RequestAuth | undefined): Who {
  return {
    editor(req, write = true) {
      if (!auth) throw new AppError('此业务需要登录身份验证。', 403);
      // 写接口的页面凭证装配层已经统一查过；读接口带 write=true 的（少数）在这里补查
      if (write && req.method === 'GET') auth.requireCsrf(req);
      return requirePermission(auth.actor(req), 'business:edit');
    },
    viewer(req) {
      const actor = auth?.actor(req);
      if (!actor) throw new AppError('请先登录管理账号。', 401);
      return actor;
    },
  };
}

/** 到货单关联的送货单原件（AI 识别时上传的），到货详情、采购到货记录、AI 导入里都能点开看 */
function sourceFileRoute(router: Router, store: Store, who: Who) {
  router.get('/sources/:sourceId/file', (req, res) => {
    who.editor(req, false);
    const s = one(
      store.db,
      rows.flow_sources.pick({ file_name: true, bytes: true, format: true }),
      'SELECT file_name,bytes,format FROM flow_sources WHERE id=?',
      z.uuid().parse(req.params.sourceId),
    );
    if (!s) throw new AppError('原件不存在。', 404);
    res.set('Content-Type', SOURCE_TYPES[s.format] || 'application/octet-stream');
    res.set('Content-Disposition', "inline; filename*=UTF-8''" + encodeURIComponent(s.file_name));
    res.send(Buffer.from(s.bytes));
  });
}

/** 采购退货：挂在到货单下，扣库存、冲减采购已到货；金额以到票或红票为准。 */
function returnRoutes({ on, store, who }: FlowRoutes) {
  const returns = new PurchaseReturns(store);
  // 查看退货记录和可退数量与到货记录一样，登录即可；退货和冲销才要 business:edit。
  on('GET /flow/returns', ({ query, req }) => {
    who.viewer(req);
    return returns.list(returnsQuerySchema.parse(query).arrivalId);
  });
  on('GET /flow/returns/returnable/:id', ({ param, req }) => {
    who.viewer(req);
    return returns.returnable(recordId(param('id'))).lines;
  });
  on('POST /flow/returns', ({ body, req }) => returns.create(who.editor(req), body), { status: 201 });
  on('POST /flow/returns/:id/reverse', ({ param, body, req }) => returns.reverse(who.editor(req), param('id'), body));
}

/** 地址上的 withMetrics 只认 '1'（定回答的形状，写在接口表的键里） */
const withMetrics = (query: unknown) => z.record(z.string(), z.unknown()).parse(query).withMetrics === '1';
type FlowListQuery = z.output<typeof flowLists.querySchema>;

/** 列表这一回怎么读：查询参数、只看已归档的、到货送货页的规则、只组装没办完的（单据页“待处理”）、先按日期圈 */
type ListPlan = { q: FlowListQuery; archivedOnly: boolean; warehouse: 'arrival' | 'delivery' | undefined; open: boolean; dated: boolean };
function listPlan(query: unknown): ListPlan {
  const q = flowLists.querySchema.parse(query),
    archivedOnly = q.archived === '1',
    warehouse = q.rules ? warehouseKind(q.kind) : undefined;
  // 到货、送货页的日期是实际发生的那天，不在库里，不按日期圈
  return { q, archivedOnly, warehouse, open: q.scope === 'open' && !archivedOnly && !warehouse, dated: !!(q.from || q.to) && !warehouse };
}

/** 先圈候选编号（只多不漏）：status=draft 只要还没核对的，“待处理”只要没办完的（open），日期范围按计划日或单据日期圈；都没有的整类读 */
function candidateIds({ store, service }: FlowRoutes, p: ListPlan, open: number[] | undefined) {
  const { q } = p;
  const sets = [
    ...(q.status === 'draft' ? [service.draftIds(q.kind)] : []),
    ...(p.open && open ? [open] : []),
    ...(p.dated ? [datedIds(store, q.kind, q.from, q.to)] : []),
  ];
  return sets.reduce<number[] | undefined>((ids, more) => {
    const kept = ids && new Set(ids);
    return kept ? more.filter((id) => kept.has(id)) : more;
  }, undefined);
}

/** rules=warehouse（到货、送货页的规则）只认到货单、送货单 */
function warehouseKind(kind: FlowListQuery['kind']) {
  if (kind === 'arrival' || kind === 'delivery') return kind;
  throw new AppError('到货、送货页的列表规则只用于到货单、送货单。', 400);
}
const isWarehouseDoc = (d: FlowDocView): d is FlowDocView<'arrival' | 'delivery'> => d.kind === 'arrival' || d.kind === 'delivery';

/** 按列表规则筛、排：到货、送货页的（到货行先补上采购单）或单据页的 */
function listRows(store: Store, p: ListPlan, docs: FlowDocView[]): FlowDocView[] {
  const { q } = p,
    from = q.from ?? '',
    to = q.to ?? '';
  return p.warehouse
    ? flowLists.warehouseRows(p.warehouse, withPurchaseRefs(store, docs.filter(isWarehouseDoc)), {
        scope: 'all', q: q.q, party: q.party, status: q.state, from, to, purchaseFilter: q.purchase,
      })
    : flowLists.rows(q.kind, docs, { archived: p.archivedOnly, scope: p.open ? 'open' : 'all', q: q.q, state: q.state, from, to });
}

/**
 * 单据列表：按种类、看哪些、搜索、状态、日期筛好排好（规则在 shared/flow-list.ts）。不带 withMetrics 回数组（下拉、助手用），
 * 带了回 { rows、筛出多少、页码、totalRecords（这一档没筛之前有几张）、metrics（页头统计，按没归档、没办完的单据算，看已归档的全是 0） }，
 * 带 page 才分页。rules=warehouse 按到货、送货页的规则筛、排（只认到货单、送货单，不看 scope、不按日期圈）。
 */
function flowList(routes: FlowRoutes, viewer: Actor, query: unknown) {
  const { store, service } = routes,
    p = listPlan(query),
    { q } = p,
    metrics = withMetrics(query);
  // 没办完的单据编号：“待处理”按它圈，页头统计按它算；只看已归档的都不要
  const open = !p.archivedOnly && (p.open || metrics) ? openIds(store, q.kind) : undefined;
  const ids = candidateIds(routes, p, open);
  // 带不带已归档的：和档案列表同一个判断（modules/core/server/http/permissions.ts 的 includeArchivedFor）
  const docs = service.list(q.kind, includeArchivedFor(viewer, q.archived), undefined, ids).filter((d) => !p.archivedOnly || d.archived);
  const rows = listRows(store, p, docs);
  if (!metrics) return rows;
  // 没归档、没办完的单据：圈的正好是全部没办完的就用圈到的，否则按编号另组装
  const live = !open
    ? []
    : p.open && !p.dated && q.status !== 'draft'
      ? docs.filter((d) => !d.archived)
      : service.list(q.kind, false, undefined, open);
  // 这一档没筛之前有几张：待处理的就是没办完的那些；没另圈的读到的就是整档，圈过的另数
  const tab = p.archivedOnly ? 'archived' : q.archived === 'all' ? 'every' : 'live';
  const totalRecords = p.open ? live.length : ids === undefined ? docs.length : tabCount(store, q.kind, tab);
  return { ...pageRows(rows, query), totalRecords, metrics: flowLists.metrics(q.kind, live) };
}

/** 只看的：单据列表、成品批次、到货记录、仓库台账、单张单据（单张放最后，不盖住上面几个地址） */
function readRoutes(routes: FlowRoutes) {
  const { on, store, service, who } = routes;
  on('GET /flow', ({ query, req }) => flowList(routes, who.viewer(req), query));
  // 成品库存按每次完工分批（只读）：和库存流水一样，登录就能看。depleted=all 取全部已发完的批次，默认只给最近 20 个
  on('GET /flow/stock-batches/:id', ({ param, query, req }) => {
    who.viewer(req);
    return service.ops.stockItemBatches(recordId(param('id')), { allDepleted: stockBatchesQuerySchema.parse(query).depleted === 'all' });
  });
  on('GET /flow/arrival-records', ({ query, req }) => {
    who.viewer(req);
    return service.arrivalRecords(arrivalRecordsQuerySchema.parse(query));
  });
  on('GET /flow/daily', ({ query, req }) => {
    who.viewer(req);
    return new WarehouseDaily(store).get(query);
  });
  on('GET /flow/:id', ({ param, req }) => {
    who.viewer(req);
    return service.get(recordId(param('id')));
  });
}

/** 登记完工、归档恢复、新建和修改：固定地址（登记完工、批量）排在 /:kind 前面 */
function saveRoutes({ on, store, service, who }: FlowRoutes) {
  on('POST /flow/production-completion/preview', ({ body, req }) => new ManualProductionCompletion(store).preview(body, who.editor(req)));
  on('POST /flow/production-completion/execute', ({ body, req }) => new ManualProductionCompletion(store).execute(body, who.editor(req)));
  // 归档、恢复（批量）：和档案同一份做法，逐条返回结果（archive.ts → modules/core/server/records/archive.ts）
  on('POST /flow/batch', ({ body, req }) => archiveFlowDocuments(service, body, who.editor(req)));
  on(
    'POST /flow/:kind',
    ({ param, body, req }) => {
      const kind = z.enum(flowKinds).parse(param('kind'));
      // 登记完工只有一个入口：production-completion/preview、execute（挂不挂生产任务都在那里登记）；这里只留编辑待入库的完工单（PUT /:id）
      if (kind === 'production') throw new AppError('登记完工请用“登记完工”，挂不挂生产任务都在那里登记。', 409);
      const actor = who.editor(req);
      flowSaveRequestSchema.parse(body);
      return service.save(kind, body, actor);
    },
    { status: 201 },
  );
  on('PUT /flow/:id', ({ param, body, req }) => {
    const actor = who.editor(req);
    flowSaveRequestSchema.parse(body);
    const id = recordId(param('id'));
    return service.save(service.get(id).kind, body, actor, id);
  });
}

/** 办一张单据：更正、核对、排期、编辑说明、确认、送达、取消和撤销 */
function documentRoutes({ on, store, service, who }: FlowRoutes) {
  // 更正已生效的到货、送货、完工单（撤销原单、另出替代单）：改数量这类只有这一条路，按单据种类分派（modules/flow/server/correction/correction.ts）；
  // 提交时正文由更正自己先校验，同一请求号重发返回上次的结果
  on('POST /flow/:id/correct', ({ param, body, req }) => correctDocument(store, recordId(param('id')), body, who.editor(req)));
  on('POST /flow/:id/correction-preview', ({ param, body, req }) => planCorrection(store, recordId(param('id')), body, who.editor(req)));
  on('POST /flow/:id/preview', ({ param, req }) => service.preview(recordId(param('id')), who.editor(req)));
  on('POST /flow/:id/schedule', ({ param, body, req }) => service.schedule(recordId(param('id')), body, who.editor(req)));
  // 已生效的到货、送货、完工单的“编辑”：只改备注这类说明，不动库存和金额，不出替代单（modules/flow/server/correction/document-info.ts）
  on('POST /flow/:id/info', ({ param, body, req }) => updateDocumentInfo(store, recordId(param('id')), body, who.editor(req)));
  on('POST /flow/:id/confirm', ({ param, body, req }) => service.confirm(recordId(param('id')), body, who.editor(req)));
  // 客户收到货：只记送达，不动库存
  on('POST /flow/:id/delivered', ({ param, body, req }) => service.markDelivered(recordId(param('id')), body, who.editor(req)));
  for (const action of flowUndoActions)
    on(`POST /flow/:id/${action}`, ({ param, body, req }) => service[action](recordId(param('id')), body, who.editor(req)));
}

/**
 * 办一张单据（/flow/:id、/flow/:id/动作）时记下它是哪种单据：地址里只有编号，校验没过时报错按这种单据的栏目叫法说
 * （送货单的地址叫“收货地址”，server/http-errors.ts 读 res.locals.fieldRecord）。编号不是数字的（returns、daily 这类）不管。
 */
function documentKindForErrors(router: Router, store: Store) {
  // 挂在 /api/flow 下，这里的地址不带 /flow
  router.all(['/:id', '/:id/:action'], (req, res, next) => {
    const id = Number(req.params.id);
    const row = Number.isSafeInteger(id) && id > 0
      ? one(store.db, rows.flow_documents.pick({ kind: true }), 'SELECT kind FROM flow_documents WHERE id=?', id)
      : undefined;
    if (row) res.locals.fieldRecord = row.kind;
    next();
  });
}

export function flowRouter(store: Store, auth?: RequestAuth) {
  const router = Router(),
    who = requester(auth);
  const routes: FlowRoutes = { on: route<FlowApi>(router, '/flow'), store, service: new FlowService(store), who };
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  documentKindForErrors(router, store);
  // 注册顺序要紧：固定地址（原件、退货、列表、台账、登记完工、批量）排在带 :id、:kind 的前面
  sourceFileRoute(router, store, who);
  returnRoutes(routes);
  readRoutes(routes);
  saveRoutes(routes);
  documentRoutes(routes);
  return router;
}
