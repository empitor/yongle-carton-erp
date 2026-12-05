import { z } from 'zod';
import { customerSchema, productSchema, type Customer, type CustomerInput, type Product, type ProductInput, type TrackedOrder } from '../shared/index.js';
import { trackedOrderViewSchema } from '../shared/index.js';
import {
  AppError, ConflictError, audit, inSavepoint, isSuperMode, notFound, requirePermission,
  snapshotBeforeDestructive, validAssistantGrant, type Actor, type Store,
} from '../../core/server/index.js';
import { InputError, onceByRequest, operationRequest } from '../../core/server/index.js';
import { planCustomerSites } from './customer-sites.js';
import { assertNewProductAllowed, productIdentityChanged } from './duplicate-records.js';
import { createCustomer, createProduct, sales, updateCustomer, updateProduct } from './records.js';
import { requireFlowHooks, requireOperationsHooks } from './registry.js';
import { requireOrderHooks, saveOrderCommand } from './save-order.js';
import { ORDER_NOT_FOUND, trackedOrder } from './tracked-orders.js';

export type SavedBusinessRecord = { customers: Customer; products: Product; orders: TrackedOrder };
type Entity = keyof SavedBusinessRecord;
export type SaveBusinessCommand<E extends Entity = Entity> =
  | { entity: E; action: 'create'; input: unknown }
  | { entity: E; action: 'update'; id: unknown; input: unknown };

// 只由后端建立：不能从请求正文、Excel 或模型输出读取来源和操作人。
export type SaveBusinessContext =
  | { source: 'manual-ui'; operatorId: string | null; actor?: Actor; superAdminMode?: boolean }
  | { source: 'reviewed-assistant'; operatorId: string; actor: Actor; approval: object; superAdminMode?: boolean }
  | { source: 'formal-import'; actor: Actor };

type SaveTarget = { id: number; version: number; includeArchived?: boolean; actor?: Actor };
type SaveJob = { input: unknown; target?: SaveTarget };

const entitySchema = z.enum(['customers', 'products', 'orders']);
const actionSchema = z.enum(['create', 'update']);
const idSchema = z.coerce.number().int().positive();
const versionSchema = z.object({ version: z.number().int().positive() });

function authorizeSave(store: Store, action: unknown, context: SaveBusinessContext) {
  if (context.source === 'formal-import') {
    if (action !== 'create') throw new AppError('正式导入只能新建业务记录。', 403);
    requirePermission(context.actor, 'business:edit');
    requirePermission(context.actor, 'import:execute');
    if (!store.db.isTransaction) throw new AppError('正式导入保存业务记录必须在导入事务内执行。', 500);
    return;
  }
  const reviewed = context.source === 'reviewed-assistant' && validAssistantGrant(context.approval, context.operatorId);
  if (context.source !== 'manual-ui' && !reviewed)
    throw new AppError('AI 与批量导入写入尚未启用，请先完成账号权限、审核与审计。', 403);
}

/** 任何需要连带读写或返回订单进度的入口，先核对登记再打开保存点。 */
function requireSaveHooks(entity: Entity, action: SaveBusinessCommand['action']) {
  if (entity === 'orders') requireOrderHooks();
  if (action !== 'update') return;
  if (entity === 'customers') requireFlowHooks();
  if (entity === 'products') requireOperationsHooks();
}

const readers = {
  customers: (store: Store, id: number, includeArchived?: boolean) => sales(store).customer(id, includeArchived),
  products: (store: Store, id: number, includeArchived?: boolean) => sales(store).product(id, includeArchived),
  orders: (store: Store, id: number, includeArchived?: boolean) => sales(store).order(id, includeArchived),
};

function saveJob(store: Store, command: SaveBusinessCommand, context: SaveBusinessContext): SaveJob {
  const { input } = command;
  if (command.action === 'create') return { input };
  const id = idSchema.parse(command.id);
  const includeArchived = context.source !== 'formal-import' && context.superAdminMode;
  if (!readers[command.entity](store, id, includeArchived))
    notFound(command.entity === 'orders' ? ORDER_NOT_FOUND : '记录不存在');
  const { version } = versionSchema.parse(input);
  return { input, target: { id, version, includeArchived, actor: context.actor } };
}

/** 客户名称和厂区一起改时，待送货单只同步一次。 */
function saveUpdatedCustomer(store: Store, input: CustomerInput, target: SaveTarget) {
  const flow = requireFlowHooks();
  const { id, version, includeArchived, actor } = target;
  return inSavepoint(store.db, () => {
    const before = sales(store).customer(id, includeArchived) ?? notFound('记录不存在');
    if (before.version !== version) throw new ConflictError();
    const sites = input.sites === undefined ? undefined : planCustomerSites(input.sites, before.sites);
    if (sites?.removed.length) {
      const numbers = flow.pendingDeliveryNumbers(store, sites.removed);
      if (numbers.length) throw new AppError('这些厂区仍被待送货单使用，不能删除：' + numbers.join('、'), 409);
      snapshotBeforeDestructive(store, 'customer-site-delete');
      flow.clearHistoricalDeliverySites(store, sites.removed);
    }
    const customer = updateCustomer(store, input, target, sites);
    flow.followCustomerEdits(store, { before, customer }, actor);
    return customer;
  });
}

const confirmsDistinct = (input: unknown) =>
  typeof input === 'object' && input !== null && 'confirmDistinct' in input && input.confirmDistinct === true;

function saveUpdatedProduct(store: Store, input: ProductInput, distinct: boolean, target: SaveTarget) {
  const operations = requireOperationsHooks();
  const { id, version, includeArchived, actor } = target;
  return inSavepoint(store.db, () => {
    const previous = sales(store).product(id, includeArchived) ?? notFound('记录不存在');
    // 只在查重字段改变时重新核对，排除正在修改的产品。
    const nextLike = {
      ...input,
      customerProductCode: input.customerProductCode ?? previous.customerProductCode,
      dimensionUnit: input.dimensionUnit !== undefined ? input.dimensionUnit : (previous.dimensionUnit ?? null),
      customerId: input.customerId !== undefined ? input.customerId : (previous.customerId ?? null),
    };
    if (productIdentityChanged(previous, nextLike)) assertNewProductAllowed(store, nextLike, distinct, id);
    const product = updateProduct(store, input, id, version, includeArchived);
    operations.syncFinishedStock(store, previous, product, actor);
    return product;
  });
}

const savers: { [E in Entity]: (store: Store, job: SaveJob) => SavedBusinessRecord[E] } = {
  customers: (store, { input, target }) => {
    const customer = customerSchema.parse(input);
    return target ? saveUpdatedCustomer(store, customer, target) : createCustomer(store, customer);
  },
  products: (store, { input, target }) => {
    const product = productSchema.parse(input);
    const distinct = confirmsDistinct(input);
    if (target) return saveUpdatedProduct(store, product, distinct, target);
    assertNewProductAllowed(store, product, distinct);
    return createProduct(store, product);
  },
  orders: (store, { input, target }) => saveOrderCommand(store, input, target),
};

export function saveBusinessRecord<E extends Entity>(
  store: Store,
  command: SaveBusinessCommand<E>,
  context: SaveBusinessContext,
): SavedBusinessRecord[E] {
  authorizeSave(store, command.action, context);
  const entity = entitySchema.parse(command.entity);
  const action = actionSchema.parse(command.action);
  requireSaveHooks(entity, action);
  return savers[command.entity](store, saveJob(store, command, context));
}

/** 人工编辑窗保存和审计在同一个保存点内。 */
export function manualWrite<E extends Entity>(store: Store, command: SaveBusinessCommand<E>, actor: Actor | null) {
  requireSaveHooks(command.entity, command.action);
  const superAdminMode = isSuperMode(actor);
  const id = 'id' in command ? Number(command.id) : null;
  const before = id
    ? (command.entity === 'orders' ? trackedOrder : readers[command.entity])(store, id, superAdminMode)
    : null;
  return inSavepoint(store.db, () => {
    const result = saveBusinessRecord(store, command, {
      source: 'manual-ui',
      operatorId: actor?.id ?? null,
      superAdminMode,
      actor: actor ?? undefined,
    });
    if (actor)
      audit(store, actor, {
        action: command.action,
        entity: command.entity,
        id: result.id,
        document: { before, after: result, beforeArchived: id ? store.archived(command.entity, id) : false },
      });
    return result;
  });
}

/** 新建订单正文里的防重复请求号：必带（编辑窗每开一次给一个） */
const orderRequestSchema = z.object({ requestId: z.uuid() });
/** 正文没带请求号：多半是升级前就开着的页面、外壳里缓存的旧网页，窗口里没有这一格，叫人刷新 */
const STALE_PAGE = '页面版本旧了，请刷新页面后重新保存（这张订单没有建）。';

/**
 * 人工新建订单（订单页的新建、收件箱的从收件新建都走这里）。
 * 同一个账号用同一个请求号重试时回原订单；没启用登录的测试也要给请求号。
 */
export function createOrder(store: Store, body: unknown, actor: Actor | null) {
  const parsed = orderRequestSchema.safeParse(body);
  if (!parsed.success) throw new InputError(STALE_PAGE);
  requireOrderHooks();
  const command = { entity: 'orders', action: 'create', input: body } as const;
  const create = () => manualWrite(store, command, actor);
  return actor
    ? onceByRequest(store, operationRequest('order-create', parsed.data.requestId, actor, body), create, trackedOrderViewSchema)
    : create();
}
