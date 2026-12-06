// 助手工具：本机数据管理（删除预览、识别工作区、数据管理命令、一键清空和它的数量预览、记录上下文）。删除本身是 records.delete（records-lifecycle.ts）。
// 数据管理命令和页面同一个 DataManagementService.execute（改尺寸单位的换算也在那里）；查删改影响用工具的一方给的 recordContext。
import { z } from 'zod';
import type { Actor } from '../../../core/server/index.js';
import { requireLocalAdministrator } from '../../../core/server/index.js';
import { lifecycleReads } from '../../../lifecycle/shared/index.js';
import { lifecycleForAdmin } from '../../../lifecycle/server/index.js';
import { businessResetSchema, businessResetScope, managementSchemas, workspaceCommandSchema } from '../../shared/index.js';
import { importStateLabel, type ImportWorkspaceView } from '../../../import/shared/index.js';
import { flowForAdmin } from '../../../flow/server/index.js';
import { rehearse } from '../../../core/server/index.js';
import { toolKit } from '../../../core/server/index.js';
import { DataManagementService } from '../data-management-service.js';
import { assistantCommand } from '../dimension-conversion.js';
import { BusinessReset } from '../business-reset.js';
import { manageWorkspaces } from '../workspace-management.js';
import { requireLocalOrSuperAdmin, type AdminContext, planTool, readTool } from './context.js';
const { fail, uuid, planInput, positive } = toolKit;
const { recordKinds, recordNames } = flowForAdmin;
type ToolPlan = toolKit.ToolPlan;

/** 给模型看的写法：版本可以不带（出卡片时补上当时的版本），其余和 workspaceCommandSchema 一样 */
const workspaceToolSchema = z.strictObject(workspaceCommandSchema.shape);
const workspacesSchema = z.union([z.strictObject({ action: z.literal('list'), requestId: uuid.optional() }), workspaceToolSchema]);
const resetPreviewSchema = z.strictObject({ scope: z.enum(businessResetScope) });
/** 识别工作区的命令里哪几种动作是删除（原件、识别结果一起删，找不回）：卡片标高风险、写后果；助手的界限也按这一份认 */
export const workspaceDeletes: readonly z.output<typeof workspaceCommandSchema>['action'][] = ['delete'];

export const managementTools = [
  readTool(
    {
      name: 'management.delete_preview',
      description:
        '查删除影响：物理删除前用，看要级联删除的、要解除引用的、库存怎么处理。已确认、有库存的也能删；涉及别的独立记录时先把清单给用户看。',
      schema: lifecycleReads.deletionSelection,
    },
    (ctx, v, who) => lifecycleForAdmin.deletions(ctx.store).preview(v, who),
  ),
  // 识别工作区的归档、恢复、复制、打开、删除：都出确认卡片，卡片上写文件名；删除（原件、识别结果一起删，找不回）
  // 按删除卡片画（助手 plan-rules.ts 的 destructivePlan）。只列出（list）直接执行（run，助手 chat/workflow-direct.ts 登记）
  planTool(
    {
      name: 'management.workspaces',
      description:
        '管理识别工作区：要列出、打开、复制、归档、恢复或删除 AI 识别的原件、任务和识别结果时用。list 列出，open 打开，fork 复制成独立任务，archive 归档，restore 恢复归档，delete 真正删除（要删就用 delete，不用 archive 代替）。修改要新 requestId；版本可以不填，卡片按当时的版本，确认前被别人改过就拒绝。不会重新识别或收费。',
      risk: 'workflow',
      schema: workspacesSchema,
    },
    {
      build: buildWorkspaces,
      commit: (ctx, plan, actor, binding) => manageWorkspaces(ctx.store, ctx.services.imports, plan.args, actor, binding),
      stamp: () => ({}),
      // 在用的每份带写好的状态叫法（和 AI 导入页同一份），不带“有没有识别结果”的英文字段，免得模型照字段说成别的词
      run: (ctx) => {
        const lists = ctx.services.imports.workspaceLists();
        const active = lists.active.map(({ hasDraft, ...w }) => ({ ...w, state: importStateLabel({ ...w, hasDraft }) }));
        return { ...lists, active, message: '已查询实际识别工作区' };
      },
    },
  ),
  planTool(
    {
      name: 'management.execute',
      description:
        '通用改数据：专门的工具做不了时用：一次改多条（items 列出编号和版本，patches 按编号给各自的改动）、改产品或库存品的尺寸单位（dimensionPolicy）。先 management.context 查影响；删除用 records.delete。要建几条互相引用的记录，一条建完拿到编号再建下一条。',
      risk: 'review',
      schema: assistantCommand,
    },
    {
      build: buildManagement,
      commit: (ctx, plan, actor, binding) => {
        requireLocalAdministrator(actor);
        return new DataManagementService(ctx.store).execute(managementArgs.parse(plan.args).input, actor, binding, 'management-assistant');
      },
      stamp: (ctx, plan, actor) => ({
        administrator: requireLocalAdministrator(actor).id,
        records: new DataManagementService(ctx.store).list(managementModule.parse(plan.args).input.module, actor).records,
      }),
    },
  ),
  planTool(
    {
      name: 'management.reset',
      description:
        '一键清空：用户明确要清空全部数据时用，调用一次，不要逐条删。business 清业务数据，ai-imports 清 AI 识别工作区和失败记录，all 都清；账号、审计和 AI 配置保留，不可恢复。出确认卡片，回复说待确认。',
      risk: 'review',
      schema: businessResetSchema,
    },
    {
      build: buildReset,
      // 方案里存的是出卡片时校验过的范围（buildReset 只存 scope），读回来按同一份结构认
      commit: (ctx, plan, actor) =>
        new BusinessReset(ctx.store, ctx.services.imports).execute(businessResetSchema.parse(plan.args), actor, { by: 'assistant' }),
    },
  ),
  readTool(
    {
      name: 'management.context',
      description:
        '查删改影响：删除或更正一条记录之前用，查关联单据、删除和更正怎么处理、最近修改。先用 records.search 或 records.get 定位 id。',
      schema: z.strictObject({ module: z.enum(recordKinds), id: positive }),
    },
    (ctx, v, who) => ctx.services.recordContext(ctx.store, v.module, v.id, requireLocalOrSuperAdmin(who)),
  ),
  readTool(
    {
      name: 'management.reset_preview',
      description: '查清空数量：一键清空前用，先把会删多少条数据告诉用户，不删东西。',
      schema: resetPreviewSchema,
    },
    resetPreview,
  ),
];

/** management.reset_preview：一键清空会删多少条（一键清空的服务自己要求本机最高管理员），财务里有记录的说明助手不能清 */
function resetPreview(ctx: AdminContext, v: z.output<typeof resetPreviewSchema>, who: Actor | null | undefined) {
  const reset = new BusinessReset(ctx.store);
  const preview = reset.preview(v.scope, requireLocalAdministrator(who));
  const total = Object.values(preview.tables).reduce((a, b) => a + b, 0);
  const financeRows = v.scope === 'ai-imports' ? 0 : reset.financeRows();
  return {
    scope: v.scope,
    total,
    ...(financeRows
      ? {
          financeRows,
          blocked:
            '财务里已有记录，助手不能执行这次清空，要到“系统维护”页面操作，那里会连财务一起清。',
        }
      : {}),
    nonEmpty: Object.fromEntries(
      Object.entries(preview.tables).filter(([, n]) => n > 0),
    ),
    closedFinancePeriods: preview.finance?.closed?.length || 0,
    workspaces: v.scope === 'business' ? undefined : ctx.services.imports.workspaceLists().active.length,
    message: '这只是预览，什么都没删。',
  };
}

function buildReset(ctx: AdminContext, tool: string, v: z.output<typeof businessResetSchema>, actor: Actor): ToolPlan {
  const reset = new BusinessReset(ctx.store, ctx.services.imports);
  if (v.scope !== 'ai-imports') reset.refuseWithFinanceData();
  const before = reset.preview(v.scope, actor, { by: 'assistant' });
  return {
    tool,
    args: { scope: v.scope },
    label:
      v.scope === 'business'
        ? '一键清空业务数据'
        : v.scope === 'ai-imports'
          ? '一键清空AI识别工作区'
          : '一键清空业务数据与AI识别工作区',
    highRisk: true,
    before,
    after: before,
    warnings: ['该操作不可撤销；账号、审计、AI配置和提示词保留。'],
  };
}

/** 卡片标题上数据管理命令的动作叫法 */
const managementVerbs: Record<z.output<typeof managementSchemas.command>['action'], string> = {
  create: '新建',
  update: '修改',
  archive: '归档',
  restore: '恢复',
  confirm: '确认',
  cancel: '取消',
  reverse: '撤销',
};

/** 数据管理命令的方案：存的是校验过的命令（改尺寸单位的换算在执行时由 execute 按当时的记录做），试执行一遍得出改后的样子 */
function buildManagement(ctx: AdminContext, tool: string, command: z.output<typeof assistantCommand>, actor: Actor, binding: string): ToolPlan {
  requireLocalAdministrator(actor);
  const service = new DataManagementService(ctx.store);
  const before = service
    .list(command.module, actor)
    .records.filter((x) => command.items.some((i) => i.id === x.record.id))
    .map((x) => x.record);
  const after = rehearse(ctx.store.db, () =>
    service.execute(command, actor, binding, 'management-assistant'),
  );
  return {
    tool,
    args: { input: command },
    // 卡片标题、执行回执都按它显示：动作用中文，不露英文值
    label:
      '数据管理：' +
      managementVerbs[command.action] +
      (recordNames[command.module] || '记录') +
      (command.items.length ? ' ' + command.items.length + ' 条' : ''),
    // 数据管理命令不删东西（删除走 records.delete），都按普通修改出卡片
    highRisk: false,
    before,
    after,
    warnings: [],
  };
}

/** 方案里存的数据管理命令（确认后执行时取出来，命令仍由服务核对）；数据版本只用到它的模块 */
const managementArgs = z.object({ input: planInput });
const managementModule = z.object({ input: z.object({ module: z.enum(recordKinds) }) });
/** 卡片上每份工作区的识别状态（叫法和 AI 导入页文件列表同一份） */
const workspaceState = (w: ImportWorkspaceView) => importStateLabel({ ...w, hasDraft: !!w.draft });
/** 卡片标题上的动作叫法 */
const workspaceVerbs: Record<string, string> = { fork: '复制', restore: '恢复', delete: '删除', archive: '归档', open: '打开' };

function buildWorkspaces(ctx: AdminContext, tool: string, args: z.output<typeof workspacesSchema>, actor: Actor): ToolPlan {
  requireLocalAdministrator(actor);
  // 只列出不出卡片（助手 chat/workflow-cards.ts 的登记只把别的动作交到这里）
  if (args.action === 'list') return fail('列出识别工作区不用确认卡片。');
  // 卡片上写文件名和识别状态，人看得出删的是哪几份；没带版本的按这时的版本，确认前被改过服务就拒绝
  const loaded = args.items.map((i) => ({ i, w: ctx.services.imports.load(i.id) }));
  const v = workspaceCommandSchema.parse({ ...args, items: loaded.map(({ i, w }) => ({ id: i.id, revision: i.revision ?? w.revision })) });
  const files = loaded.map(({ i, w }) => ({ id: i.id, fileName: w.fileName, state: workspaceState(w) }));
  // 删除（原件、识别结果一起删，找不回）卡片标成高风险、写明后果
  const deletes = workspaceDeletes.includes(v.action);
  return {
    tool,
    args: v,
    label: workspaceVerbs[v.action] + '识别工作区 ' + files.length + ' 份：' + files.map((f) => f.fileName).join('、'),
    highRisk: deletes,
    before: files,
    after: { count: v.items.length },
    warnings: deletes ? ['原件和识别结果一起删，删除后找不回；已正式导入的订单不受影响。'] : [],
  };
}
