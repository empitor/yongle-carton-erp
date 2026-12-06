import { createHash, randomUUID } from 'node:crypto';
import type { Store } from '../../core/server/index.js';
import type { Actor } from '../../core/server/index.js';
import type { AdminImports } from './sockets/admin-needs.js';
import { requireLocalAdministrator } from '../../core/server/index.js';
import { AppError, assertPreviewCurrent, previewDigest } from '../../core/server/index.js';
import { audit, count, exists, inSavepoint } from '../../core/server/index.js';
import { snapshotBeforeDestructive } from '../../core/server/index.js';
import { resetParticipants } from '../../core/server/index.js';
import {
  clearArchiveNow,
  commitWorkspacesNow,
  deferResetCleanup,
  finishLater,
  stageWorkspaces,
  type ResetFiles,
} from './reset-archive.js';
import type { z } from 'zod';
import type { BusinessResetScope, ResetPreview, ResetResult, resetRequestSchema } from '../shared/index.js';

/** 校验过的初始化请求（页面在接口这层、助手在出卡片时按结构校验过） */
type ResetRequest = z.output<typeof resetRequestSchema>;

/**
 * 谁发起的：页面（本机管理员在数据管理里点的）连财务一起清，已结账的期间要在预览里勾选；
 * 助手不做财务写入，财务里有记录就不替用户清业务，交回给页面。
 */
export type ResetBy = 'page' | 'assistant';
/** 初始化要用识别导入的两件事：清空工作区（先搬到一旁，办成了再真删）、删原件归档（装配传进来的识别导入总入口） */
type ResetImports = Pick<AdminImports, 'stageAllWorkspaces' | 'clearArchive'>;
/** 清业务数据必须有这几个模块各自清自己的表（modules/core/server/records/deletion-rules.ts 的 registerReset；别的模块登记了也一起清），连财务一起清再加财务 */
const businessModules = [
  '客户产品订单',
  '收件箱',
  '识别导入',
  '单据流转',
  '采购库存',
  '单据导出',
  '基础',
] as const;
const financeModules = ['财务'] as const;
const businessParticipants = (includeFinance: boolean) => includeFinance
  ? resetParticipants([...businessModules, ...financeModules])
  : resetParticipants(businessModules, financeModules);
const financeParticipants = () => resetParticipants(financeModules).filter((r) => r.module === '财务');
/** 一个模块登记的一段初始化规则（基础的 registerReset 登记、resetParticipants 按顺序交出） */
type ResetRules = ReturnType<typeof resetParticipants>[number];
/** 各张表现在有多少条（按清空语句的同一个条件数） */
export function resetCounts(store: Store, r: ResetRules, scope: 'all' | 'reported' = 'all'): Record<string, number> {
  return Object.fromEntries(Object.entries(r.tables)
    .filter(([, operation]) => scope === 'all' || !operation.internal)
    .map(([table, operation]) => [table, operation.count(store.db)]));
}
export function resetClear(store: Store, r: ResetRules) {
  for (const operation of Object.values(r.tables)) operation.clear(store.db);
  r.after?.(store);
}
/** 真正清空时调用方给的：预览里勾选的结果和摘要，有识别导入时清工作区、删原件归档的办法 */
type ResetOptions = {
  clearClosedFinance?: boolean;
  previewDigest?: string;
  /** 把全部 AI 工作区搬到一旁（初始化办成了再真删，没办成搬回去） */
  workspaces?: () => NonNullable<ResetFiles['staged']>;
  /** 清空导入台账后一并删掉原件归档，返回删掉的份数。 */
  archive?: () => number;
};

/**
 * 初始化业务数据（数据管理最下面的“初始化业务数据”和助手的 management.reset）：
 * 清空业务记录与/或 AI 识别工作区。账号、审计、AI 配置、提示词和单据模板保留；
 * 清业务记录时导入台账没了，正式导入留下的原件归档一并删。不可撤销，只限本机最高管理员。
 */
export class BusinessReset {
  constructor(
    readonly store: Store,
    readonly imports?: ResetImports,
  ) {}

  /** 财务里还有多少条记录。助手不做财务写入，有记录就不能替用户清空业务。 */
  financeRows() {
    return financeParticipants()
      .reduce(
        (n, r) => n + Object.values(resetCounts(this.store, r)).reduce((a, b) => a + b, 0),
        0,
      );
  }

  /** 只清业务不清财务会留下指向空单据的财务记录；助手又不能写财务，所以交回给页面。 */
  refuseWithFinanceData() {
    const rows = this.financeRows();
    if (rows)
      throw new AppError(
        '财务里已有 ' +
          rows +
          ' 条记录，只清业务会留下对不上的财务数据。请到“系统维护”页面操作，那里会连财务一起清。',
        409,
      );
  }

  /**
   * 清空范围：各张表现有多少条（给人看）。页面发起的还说已结账的期间（finance.closed），
   * 勾选“连已结账的一起清”（clearClosedFinance）后给出摘要（finance.digest），提交时带回来。
   */
  preview(
    scope: BusinessResetScope,
    who: Actor,
    options: { by?: ResetBy; clearClosedFinance?: boolean } = {},
  ): ResetPreview {
    requireLocalAdministrator(who);
    const includeFinance = (options.by ?? 'page') === 'page',
      clearClosedFinance = !!options.clearClosedFinance;
    // 只清 AI 工作区时不动业务表：没有要数的表
    const tables = scope === 'ai-imports' ? {} : this.counts(includeFinance);
    // 已经结账的期间由财务说（初始化要用户在预览里明确勾选才清）
    const closed =
      scope === 'ai-imports' || !includeFinance
        ? []
        : financeParticipants().flatMap((r) =>
          (r.protectedRows?.(this.store) ?? []).map(({ key, version }) => ({ period: key, version })),
        );
    const finance =
      includeFinance && scope !== 'ai-imports'
        ? {
            closed,
            allowed: !closed.length || clearClosedFinance,
            clearClosedFinance,
            digest: previewDigest({ scope, tables, closed, clearClosedFinance }),
          }
        : null;
    return { scope, tables, ...(finance ? { finance } : {}) };
  }

  /**
   * 执行初始化（页面 POST /api/management/reset、助手执行 management.reset 方案）：收调用方按结构校验过的请求。
   * 助手发起的财务里有记录就拒绝；清 AI 工作区要有识别导入，没配置在动数据之前就停下。
   */
  execute(v: ResetRequest, who: Actor, options: { by?: ResetBy } = {}): ResetResult {
    const by = options.by ?? 'page',
      imports = this.imports;
    if (by === 'assistant' && v.scope !== 'ai-imports') this.refuseWithFinanceData();
    if ((v.scope === 'all' || v.scope === 'ai-imports') && !imports)
      throw new AppError('AI导入服务未配置，未执行清理。', 503);
    return runReset(this.store, v.scope, who, by, {
      clearClosedFinance: v.clearClosedFinance,
      previewDigest: v.previewDigest,
      ...(imports ? { workspaces: () => imports.stageAllWorkspaces(who) } : {}),
      // 只清工作区时导入台账还在，原件归档要留着；清业务记录时台账没了，归档跟着清。
      ...(imports && v.scope !== 'ai-imports' ? { archive: () => imports.clearArchive(who) } : {}),
    });
  }

  /** 各张表现有多少条（给人看清空范围）：各模块数自己的表 */
  private counts(includeFinance: boolean): Record<string, number> {
    return countTables(this.store, includeFinance);
  }
}

/** 各张表现在有多少条：各模块按自己的清空语句数（同名的表后数的为准） */
function countTables(store: Store, includeFinance: boolean): Record<string, number> {
  return Object.fromEntries(
    businessParticipants(includeFinance).flatMap((r) => Object.entries(resetCounts(store, r, 'reported'))),
  );
}

/** 缺 AI 导入存储时的说法：在动任何数据之前就停下 */
function noWorkspaces(): never {
  throw new AppError('AI导入存储尚未配置，未执行清理。', 503);
}

/** 有已结账的期间：要在预览里勾选过；勾选了，预览之后表里的条数、已结账的期间变了就重新预览 */
function assertClosedFinanceChosen(store: Store, scope: BusinessResetScope, actor: Actor, by: ResetBy, options: ResetOptions) {
  const preview = new BusinessReset(store).preview(scope, actor, {
    by,
    clearClosedFinance: options.clearClosedFinance,
  });
  if (!preview.finance?.closed.length) return;
  if (!preview.finance.allowed)
    throw new AppError(
      '存在已结账财务数据，请在初始化预览中明确勾选并提交对应范围。',
      409,
      'finance-reset-preview',
    );
  assertPreviewCurrent(options.previewDigest, preview.finance.digest);
}

/** 各模块清自己的表（财务连带清掉启用月份、科目的“用过”标记）：返回清之前各表的条数和范围摘要 */
function clearTables(store: Store, scope: BusinessResetScope, includeFinance: boolean) {
  const participants = businessParticipants(includeFinance),
    before = countTables(store, includeFinance),
    tables = Object.keys(before),
    digest = createHash('sha256').update(JSON.stringify({ scope, tables })).digest('hex');
  const db = store.db;
  db.exec('PRAGMA defer_foreign_keys=ON');
  inSavepoint(db, () => {
    for (const r of participants) resetClear(store, r);
    // 编号不复用由 AUTOINCREMENT 保证：初始化只清表，不动 sqlite_sequence。
    if (exists(db, 'PRAGMA foreign_key_check'))
      throw new AppError('初始化后的业务关联检查未通过，已回滚。', 409);
  });
  return { before, digest };
}

/** 清业务表（拍快照、各模块清自己的表）；只清 AI 工作区时不动业务表 */
function clearBusiness(store: Store, scope: BusinessResetScope, by: ResetBy) {
  if (scope === 'ai-imports') return { total: 0, digest: null };
  snapshotBeforeDestructive(store, 'reset');
  const { before, digest } = clearTables(store, scope, by === 'page');
  return { total: Object.values(before).reduce((sum, n) => sum + n, 0), digest };
}

/** 记初始化那条审计（带初始化编号），返回它的编号：在外层事务里时，外层提交了它才在 */
function recordReset(f: ResetFiles, done: { businessCount: number; aiImports: number; digest: string | null; cleanup: string }) {
  audit(f.store, f.actor, {
    action: 'business-reset',
    entity: f.scope,
    id: null,
    document: { scope: f.scope, ...done, resetId: f.resetId },
  });
  // last_insert_rowid 是非负整数，按 count 取第一列
  return count(f.store.db, 'SELECT last_insert_rowid()');
}

/**
 * 真正清空：先把 AI 工作区搬到一旁（搬不动就什么都不动），再清业务表、记审计，最后真删工作区和原件归档。
 * 还在外层事务里（助手执行方案时的 SAVEPOINT）时外层之后仍可能整体回滚，而文件和工作区库不跟着回滚：
 * 真删等外层提交了再办，外层回滚就把工作区搬回去、原件归档留着。workspaces、archive 由调用方按有没有识别导入给出。
 */
function runReset(store: Store, scope: BusinessResetScope, who: Actor, by: ResetBy, options: ResetOptions): ResetResult {
  const actor = requireLocalAdministrator(who);
  if (scope !== 'ai-imports') assertClosedFinanceChosen(store, scope, actor, by, options);
  // 缺AI导入存储时在动任何数据之前就停下，不留下“业务清了、工作区没清”的半截状态。
  const staged = scope === 'business' ? null : stageWorkspaces(options.workspaces ?? noWorkspaces());
  let cleared: ReturnType<typeof clearBusiness>;
  try {
    cleared = clearBusiness(store, scope, by);
  } catch (e) {
    staged?.restore();
    throw e;
  }
  const files: ResetFiles = { store, actor, scope, resetId: randomUUID(), staged, archive: options.archive };
  const nested = store.db.isTransaction && !!(staged || options.archive);
  // 不在事务里：业务表已经提交，工作区当场真删（有删不掉的在记审计之前就报，原件归档不删）
  const aiImports = staged ? (nested ? staged.staged.length : commitWorkspacesNow(files)) : 0;
  let auditRow: number;
  try {
    auditRow = recordReset(files, {
      businessCount: cleared.total,
      aiImports,
      digest: cleared.digest,
      cleanup: !staged && !options.archive ? 'none' : nested ? 'after-commit' : 'now',
    });
  } catch (e) {
    // 外层事务里还没登记“等外层结束再办”：搬走的工作区现在就搬回去（不在事务里的已经真删了，不用搬）
    if (nested) staged?.restore();
    throw e;
  }
  // 只清工作区的回份数（count），清业务的回条数和工作区份数
  const result: ResetResult =
    scope === 'ai-imports' ? { scope, count: aiImports } : { scope, count: cleared.total, aiImports, archives: 0 };
  if (nested) {
    deferResetCleanup({
      store,
      resetId: files.resetId,
      auditRow,
      committed: () => finishLater(files),
      rolledBack: () => staged?.restore(),
    });
    result.cleanup = 'after-commit';
    return result;
  }
  if (!options.archive) return result;
  // 导入台账（import_executions）已清空，原件归档再无引用，留着只会把客户文件留在服务器上。
  const done = clearArchiveNow(store, actor, scope, files.resetId, options.archive);
  result.archives = done.archives;
  if (done.warning) result.warnings = [done.warning];
  return result;
}
