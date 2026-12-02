import { orderedCustomersByProduct, productHasOrders } from './products.js';
import { sales } from './records.js';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { InputError, includeArchivedFor, includeArchivedForRecord, isSuperMode, notFound, onceByRequest, operationRequest, requirePermission, route, type Actor, type RequestAuth, type Store } from '../../core/server/index.js';
import { customerList, listFields, orderList, productList } from './record-lists.js';
import { manualWrite } from './save-record.js';
import { assertOrderStatusKept, requireOrderHooks } from './save-order.js';
import { changeOrderStatus } from './order-status.js';
import { ORDER_NOT_FOUND, trackedOrder } from './tracked-orders.js';
import { recordStatusActions, type RecordsApi, trackedOrderViewSchema } from '../shared/index.js';

/*
 * 客户、产品、订单的接口（挂在 /api 下，接口表 modules/sales/shared/records-api.ts）：列表、单条、新建、修改，订单的状态动作。
 * 只取参数、判断权限、调服务；页面凭证由装配层对写接口统一检查。六类档案的批量归档、恢复在删除归档（modules/lifecycle/server/lifecycle-router.ts）。
 */
/** 新建订单正文里的防重复请求号：必带（编辑窗每开一次给一个） */
const orderRequestSchema = z.object({ requestId: z.uuid() });
/** 正文没带请求号：多半是升级前就开着的页面、外壳里缓存的旧网页，窗口里没有这一格，叫人刷新 */
const STALE_PAGE = '页面版本旧了，请刷新页面后重新保存（这张订单没有建）。';

/** 同一个账号用同一个请求号重试时回原订单；没启用登录的测试也要给请求号。 */
function createOrder(store: Store, body: unknown, actor: Actor | null) {
  const parsed = orderRequestSchema.safeParse(body);
  if (!parsed.success) throw new InputError(STALE_PAGE);
  requireOrderHooks();
  const command = { entity: 'orders', action: 'create', input: body } as const;
  const create = () => manualWrite(store, command, actor);
  return actor
    ? onceByRequest(store, operationRequest('order-create', parsed.data.requestId, actor, body), create, trackedOrderViewSchema)
    : create();
}

export function recordsRouter(store: Store, auth?: RequestAuth) {
  const router = Router();
  const on = route<RecordsApi>(router);
  const actorOf = (req: Request) => auth?.actor(req);
  /** 写的路（改订单）里已归档的要超级管理员模式 */
  const elevated = (req: Request) => isSuperMode(actorOf(req));
  /** 按编号读一条带不带已归档的：和已归档列表同一条线（modules/core/server/http/permissions.ts） */
  const readsArchived = (req: Request) => includeArchivedForRecord(actorOf(req));
  /** 列表的查询参数和带不带已归档的：全站同一个判断（modules/core/server/http/permissions.ts） */
  const listQuery = (req: Request, query: unknown) => {
    const fields = listFields(query);
    return { fields, includeArchived: includeArchivedFor(actorOf(req), fields.archived) };
  };
  const recordId = (raw: string) => z.coerce.number().int().positive().parse(raw);
  /** 手工保存：开了登录就要业务编辑权限 */
  const editor = (req: Request) => (auth ? requirePermission(auth.actor(req), 'business:edit') : null);
  const created = { status: 201 };

  on('GET /customers', ({ query, req }) => {
    const { fields, includeArchived } = listQuery(req, query);
    return customerList(store, fields, includeArchived);
  });
  on('GET /products', ({ query, req }) => {
    const { fields, includeArchived } = listQuery(req, query);
    return productList(store, fields, includeArchived);
  });
  /** 单条读回带上归档标记，和列表那一行同一个来源：从哪一档、哪个链接打开，详情都按记录本身显示 */
  const withArchived = <T extends { id: number }>(entity: 'customers' | 'products' | 'orders', row: T) => ({
    ...row,
    archived: store.archived(entity, row.id),
  });
  on('GET /customers/:id', ({ param, req }) =>
    withArchived('customers', sales(store).customer(recordId(param('id')), readsArchived(req)) ?? notFound('客户不存在')),
  );
  on('GET /products/:id', ({ param, req }) => {
    const id = recordId(param('id'));
    const product = sales(store).product(id, readsArchived(req)) ?? notFound('产品不存在');
    const ordered = productHasOrders(store, id);
    const orderedCustomers = product.customerId == null ? orderedCustomersByProduct(store, [id]).get(id) : undefined;
    return { ...withArchived('products', product), ordered, ...(orderedCustomers?.length ? { orderedCustomers } : {}) };
  });
  on('POST /customers', ({ body, req }) => manualWrite(store, { entity: 'customers', action: 'create', input: body }, editor(req)), created);
  on('POST /products', ({ body, req }) => manualWrite(store, { entity: 'products', action: 'create', input: body }, editor(req)), created);
  on('PUT /customers/:id', ({ param, body, req }) =>
    manualWrite(store, { entity: 'customers', action: 'update', id: param('id'), input: body }, editor(req)),
  );
  on('PUT /products/:id', ({ param, body, req }) =>
    manualWrite(store, { entity: 'products', action: 'update', id: param('id'), input: body }, editor(req)),
  );

  on('GET /orders', ({ query, req }) => {
    const { fields, includeArchived } = listQuery(req, query);
    return orderList(store, fields, includeArchived);
  });
  on('GET /orders/:id', ({ param, req }) =>
    withArchived('orders', trackedOrder(store, recordId(param('id')), readsArchived(req)) ?? notFound(ORDER_NOT_FOUND)),
  );
  // 和读这张订单同一个范围（已归档的和已归档列表同一条线）
  on('GET /orders/:id/sole-products', ({ param, req }) => {
    const order = sales(store).order(recordId(param('id')), readsArchived(req)) ?? notFound(ORDER_NOT_FOUND);
    return { productIds: sales(store).soleProductIds(order) };
  });
  on('POST /orders', ({ body, req }) => createOrder(store, body, editor(req)), created);
  on('PUT /orders/:id', ({ param, body, req }) => {
    assertOrderStatusKept(store, recordId(param('id')), body, elevated(req));
    return manualWrite(store, { entity: 'orders', action: 'update', id: param('id'), input: body }, editor(req));
  });
  // 确认、退回待确认、取消（要原因）、恢复为待确认：各一个地址，和单据的 /flow/:id/cancel 一样的写法（order-status.ts）
  for (const action of recordStatusActions)
    on(`POST /orders/:id/${action}`, ({ param, body, req }) =>
      changeOrderStatus(store, recordId(param('id')), action, body, actorOf(req)),
    );
  return router;
}
