// 只管：records.propose_save 新建、修改记录——生成方案时试算校验，执行时交给和人工同一个保存服务（executeSave）。
// 各模块的保存服务、改状态的动作、交给录入结构前怎么补全、什么算高风险、卡片提醒在各业务模块的记录适配里（../record-adapters.ts 的表）。
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import type { Actor, Store } from '../../../core/server/index.js';
import { isSuperMode } from '../../../core/server/index.js';
import { AppError } from '../../../core/server/index.js';
import { DataManagementService } from '../data-management-service.js';
import { saveHow } from '../managed-save.js';
import { isLocalAdministrator } from '../../../core/server/index.js';
import { type AdminContext, planTool } from './context.js';
import { rehearse } from '../../../core/server/index.js';
import { isManagedModule, managedAdapters, orderRecords, recordAdapters } from '../record-adapters.js';
import { moduleName, recordKindOf } from './record-modules.js';
import { moduleSchema, type Module, type ModuleRecord, recordRow, recordVersion } from './record-rows.js';
import { toolKit } from '../../../core/server/index.js';
const { positive } = toolKit;
type ToolPlan = toolKit.ToolPlan;

/** 一次新建几条最多 20 条 */
const ITEMS_MAX = 20;
/** 改一条传 id 和 patch；新建一条传 patch；一次新建几条同类记录传 items（几种产品的生产任务、几张送货单），出一张卡片 */
const saveSchema = z
  .strictObject({
    module: moduleSchema,
    id: positive.optional(),
    patch: z.record(z.string(), z.unknown()).optional(),
    items: z.array(z.record(z.string(), z.unknown())).min(2).max(ITEMS_MAX).optional(),
    confirmDistinct: z.boolean().optional(),
  })
  .refine((v) => (v.items ? !v.patch && !v.id : !!v.patch), '改一条或新建一条传 patch；一次新建几条传 items（不带 id、patch）');
/** 方案里存的一条保存：哪个模块、哪条（新建没有）、交给保存服务的输入、改了哪些字段、改状态的原因 */
const saveArgs = z.object({
  module: moduleSchema,
  id: positive.optional(),
  input: z.record(z.string(), z.unknown()),
  fields: z.array(z.string()).optional(),
  reason: z.string().optional(),
  confirmDistinct: z.boolean().optional(),
});
type SaveJob = {
  module: Module;
  id?: number;
  input: Record<string, unknown>;
  fields: readonly string[];
  reason?: string;
  confirmDistinct?: boolean;
};

export const recordSaveTools = [
  planTool({
    name: 'records.propose_save',
    description:
      '新建或修改记录：id 空是新建，patch 只写改动；同类多条用 items 出一张卡片。字段写法先用 records.search 带 describe:true 看；查不到档案且用户已给名称规格就直接新建，没说的选填项留空。订单税率写数字，如 13 表示 13%。改订单、采购状态在 patch 写 status，取消带 reason；导出订货单会自动标已订货。',
    risk: 'review',
    schema: saveSchema,
  }, {
    build: buildSave,
    commit: (ctx, plan, actor, binding) => {
      const one = (a: z.output<typeof saveArgs>) => executeSave(ctx.store, { ...a, fields: a.fields || [] }, actor, binding);
      return plan.args.items ? { results: z.array(saveArgs).parse(plan.args.items).map(one) } : one(saveArgs.parse(plan.args));
    },
  }),
];

/**
 * 订单、采购单的状态变了：改调记录适配给的状态动作（和页面详情里的“确认 / 退回 / 取消 / 恢复”同一个服务函数；
 * 采购单比的是基础状态）；同时改了别的内容的，先按原状态保存内容。状态没变返回 null，照常保存。
 */
function saveStatus(store: Store, job: SaveJob & { id: number }, actor: Actor, binding: string) {
  const { module, id, input } = job;
  const { status } = recordAdapters[module];
  if (!status) return null;
  const current = status.current(store, id);
  if (!current || input.status === current.from) return null;
  const { from } = current,
    to = String(input.status);
  const change = status.change(from, to);
  if (!change)
    throw new AppError(
      moduleName(module) + '现在是“' + from + '”，不能直接改成“' + to + '”。生产中、待发货、已发货由生产和送货单据推进。',
    );
  const version = job.fields.some((k) => k !== 'status')
    ? z.object({ version: z.number() }).parse(executeSave(store, { ...job, input: { ...input, status: from }, fields: [] }, actor, binding)).version
    : current.version;
  const statusInput = { expectedVersion: version, requestId: randomUUID(), reason: job.reason };
  return change(store, id, statusInput, actor);
}

/**
 * 交给记录适配的保存（和人工同一个保存服务）：执行器在这里现发确认卡片凭据（saveHow），客户产品订单转交给保存服务核对、来源记成人核对过的助手。
 * 单据：本机管理员改已有单据走数据管理命令（和数据管理页同一个入口），别的交给单据流转保存
 */
function executeSave(store: Store, job: SaveJob, actor: Actor, binding: string): unknown {
  const { module, id, input } = job;
  const statusChanged = id ? saveStatus(store, { ...job, id }, actor, binding) : null;
  if (statusChanged) return statusChanged;
  const adapter = recordAdapters[module],
    record = adapter.record;
  if (adapter.managedUpdate && id && isLocalAdministrator(actor) && isManagedModule(record))
    return new DataManagementService(store).execute(
      {
        requestId: randomUUID(),
        module: record,
        action: 'update',
        items: [{ id, version: input.version }],
        patch: managedAdapters[record].parse(input),
        reason: '用户通过助手修改单据',
      },
      actor,
      binding,
      'management-assistant',
    ).results[0];
  if (!adapter.save) throw new AppError('此模块不允许直接修改。', 403);
  return adapter.save(store, id, input, saveHow(actor, 'management-assistant', job.confirmDistinct));
}

/**
 * 一次新建几条同类记录：逐条按新建一条的同一套校验和试算出方案，合成一张卡片；确认时逐条交给同一个保存服务
 * （和页面“安排生产”窗口一次排几种产品一样，每条一张任务），整张卡片在一个事务里，有一条不成就都不建。
 */
function buildMany(
  ctx: AdminContext,
  tool: string,
  asked: { module: Module; items: Record<string, unknown>[]; confirmDistinct?: boolean },
  actor: Actor,
  binding: string,
): ToolPlan {
  const { module, items, confirmDistinct } = asked;
  const children = items.map((patch) => buildSave(ctx, tool, { module, patch, confirmDistinct }, actor, binding));
  return {
    tool,
    args: { module, items: children.map((c) => c.args) },
    label: '新建' + moduleName(module) + ' ' + children.length + ' 条',
    highRisk: children.some((c) => c.highRisk),
    before: null,
    after: children.map((c) => c.after),
    warnings: [...new Set(children.flatMap((c) => c.warnings))],
  };
}

/** 和人工表单同一份录入规则（数据管理页那种记录的 parse） */
function parseInput(module: Module, candidate: Record<string, unknown>): Record<string, unknown> {
  const record = recordKindOf(module);
  if (!isManagedModule(record)) throw new AppError('此模块不允许直接修改。', 403);
  return managedAdapters[record].parse(candidate);
}
/** 系统派生的字段：模型不能直接改（订单、采购单的 status 除外，走状态动作） */
const derivedFields = [
  'id',
  'version',
  'createdAt',
  'updatedAt',
  'archived',
  'quantityUnits',
  'receivedUnits',
  'receivedQuantity', 'remainingQuantity', 'remainingUnits', 'receivedAmount',
  'shippedQuantity', 'shippingProgress', 'shippingSummary', 'shippingStatus',
  'arrivalProgress', 'arrivalSummary', 'arrivalStatus', 'businessStatus',
  'balanceUnits',
  'status',
];
/** 能在补丁里改状态的模块（订单、采购单） */
const withStatus = (module: Module) => !!recordAdapters[module].status;
/** 模型写了系统派生的字段：不收 */
function refuseDerived(module: Module, patch: Record<string, unknown>) {
  if (Object.keys(patch).some((k) => derivedFields.includes(k) && !(k === 'status' && withStatus(module))))
    throw new AppError('模型不能直接修改系统派生字段。');
}
/** 写了表单结构里没有的字段（结构会悄悄去掉它，写了等于没写）：说清楚 */
function refuseUnknown(fields: readonly string[], parsed: Record<string, unknown>) {
  const unknown = fields.filter((k) => !Object.hasOwn(parsed, k));
  if (unknown.length)
    throw new AppError('不支持的业务字段：' + unknown.join('、') + '。产品加工要求/备注使用requirements，不能写入不存在的字段。');
}
/**
 * 交给表单结构核对的样子：原记录 + 改的字段 + 版本，再由记录适配补上各模块的（产品的价格、采购单的基础状态、
 * 订单明细的分、客户的收货厂区、库存种类）
 */
function candidateFor(module: Module, patch: Record<string, unknown>, before: ModuleRecord | undefined) {
  const merged: Record<string, unknown> = { ...before, ...patch, ...(before ? { version: recordVersion(before) } : {}) };
  const { candidate } = recordAdapters[module];
  return candidate ? candidate(merged, patch, before) : merged;
}
/** 新建一张订单的内容（从收件新建订单用）：和 records.propose_save 新建订单同一套核对和补全 */
export function newOrderInput(patch: Record<string, unknown>) {
  refuseDerived('orders', patch);
  const parsed = parseInput('orders', candidateFor('orders', patch, undefined));
  refuseUnknown(Object.keys(patch), parsed);
  return parsed;
}
/** 改归档的，或记录适配说要标的（订单已发货），卡片标成高风险 */
function highRiskOf(module: Module, before: ModuleRecord | undefined, input: Record<string, unknown>) {
  const { highRisk } = recordAdapters[module];
  return !!before?.archived || (!!highRisk && highRisk(before, input));
}
/** 卡片提醒：记录适配给的（单据什么时候动库存），按“是另一个产品”提交的另提醒核对 */
function warningsOf(module: Module, confirmDistinct?: boolean) {
  const base = recordAdapters[module].warnings ?? [];
  return confirmDistinct ? [...base, '已按“是另一个产品”提交，请核对与现有同名产品的尺寸材质不同后再确认。'] : [...base];
}

function buildSave(ctx: AdminContext, tool: string, asked: z.output<typeof saveSchema>, actor: Actor, binding: string): ToolPlan {
  if (asked.items)
    return buildMany(
      ctx,
      tool,
      { module: asked.module, items: asked.items, confirmDistinct: asked.confirmDistinct },
      actor,
      binding,
    );
  const { module, id } = asked;
  if (module === 'movements') throw new AppError('库存流水不可直接编辑。');
  // 订单、采购单改状态时一起给的原因（取消必填），不是记录的字段
  const { reason: rawReason, ...patch } = asked.patch ?? {},
    statusReason = withStatus(module) && typeof rawReason === 'string' && rawReason.trim() ? rawReason.trim() : undefined;
  if (rawReason !== undefined && !withStatus(module)) patch.reason = rawReason;
  const before = id ? recordRow(ctx.store, module, actor, isSuperMode(actor), id) : undefined;
  if (id && !before) throw new AppError('记录不存在或已归档。', 404);
  const candidate = candidateFor(module, patch, before);
  refuseDerived(module, patch);
  const parsed = parseInput(module, candidate),
    input = { ...parsed, ...(before ? { version: recordVersion(before) } : {}) },
    fields = Object.keys(patch),
    confirmDistinct = module === 'products' && asked.confirmDistinct === true ? true : undefined,
    after = rehearse(ctx.store.db, () => {
      refuseUnknown(fields, parsed);
      return executeSave(ctx.store, { module, id, input, fields, reason: statusReason, confirmDistinct }, actor, binding);
    });
  return {
    tool,
    args: {
      module,
      id,
      input,
      fields,
      ...(statusReason ? { reason: statusReason } : {}),
      ...(confirmDistinct ? { confirmDistinct: true } : {}),
    },
    label: (id ? '修改' : '新建') + moduleName(module),
    highRisk: highRiskOf(module, before, input),
    before: before ?? null,
    after,
    warnings: warningsOf(module, confirmDistinct),
  };
}

/** 新建一张订单（从收件新建订单用）：和 records.propose_save 新建订单同一个保存入口，执行器现发凭据，来源记成人核对过的助手 */
export function createOrder(store: Store, order: Record<string, unknown>, actor: Actor) {
  return orderRecords.save(store, undefined, order, saveHow(actor, 'management-assistant'));
}
