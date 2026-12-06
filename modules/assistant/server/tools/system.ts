// 系统维护的助手工具：查看系统状态（含运行多久、磁盘）、数据库体检、一键清空的影响预览、马上做一次完整备份（只读的三个和备份的执行）。
import { existsSync, readdirSync, statSync, statfsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import type { Store } from '../../../core/server/index.js';
import type { Actor } from '../../../core/server/index.js';
import { AppError, count as countRows, currentSchemaVersion, many, readBackupManifest, resetParticipants } from '../../../core/server/index.js';
import { toolSpec, workflowTool } from './context.js';
import { audit } from '../../../core/server/index.js';
import { BusinessReset } from '../../../admin/server/index.js';
import { negativeStock, operationsForAssistant } from '../../../operations/server/index.js';
import { flowReads } from '../../../flow/server/index.js';
import { financeForAssistant } from '../../../finance/server/index.js';
import { unassignedProducts } from '../../../sales/server/index.js';
import { businessResetScope } from '../../../admin/shared/index.js';
import { createFullBackup } from '../../../core/server/index.js';
import { APP_VERSION, MIB, UNITS_PER_QUANTITY } from '../../../core/shared/index.js';

const resetPreviewSchema = z.strictObject({ scope: z.enum(businessResetScope) });
/** 备份出确认卡片：每次多出一份完整备份，手动做的不会自动清理；人点确认后用 AssistantExtraTools（extra-tools.ts）备份 */
const backupTool = workflowTool(
  {
    name: 'system.backup',
    description:
      '马上做一次完整备份：用户要求才做，和每日自动备份内容一样。恢复备份助手做不了，告诉用户停机后运行 npm run restore。',
    schema: z.strictObject({}),
  },
  {
    card: (ctx) => {
      ctx.conversation.check();
      return {
        label: '马上做一次完整备份',
        summary: [
          { label: '会多出', value: '一份完整备份：整个数据目录（业务库、附件、识别文件、设置），和每日自动备份内容一样' },
          { label: '放在', value: '备份目录；手动做的不会自动清理，多了要自己删' },
        ],
      };
    },
    confirmed: (ctx) => systemBackup(ctx.own.extras, ctx.conversation),
  },
);
// 只读的三个执行在 extra-tools.ts（AssistantExtraTools 的 read）
export const systemTools = [
  toolSpec({
    name: 'system.status',
    description: '查系统状态：版本、运行时长、数据库大小、剩余磁盘、主要记录数、最近备份；备份失败看 jobs.status。',
    risk: 'read',
    schema: z.strictObject({}),
  }),
  toolSpec({
    name: 'system.check',
    description:
      '数据库体检：完整性、断开的关联、负库存、库存一致性（撤销的单据流水冲平、没生效的没有流水、流水结余、采购已到货），' +
      '库存和账面价值（最近算过成本的月份：成本表对流水数量、对总账存货金额，数量为 0 还有金额），' +
      '财务同步单据有没有漏看（漏了就全部重核），' +
      '内容读不出来的记录（列表、汇总略过的，财务同步不了的），没定所属客户的产品。只读，不改数据。' +
      '约需几秒到十几秒，期间别人的操作会稍等；跑之前先告诉用户。',
    risk: 'read',
    schema: z.strictObject({}),
  }),
  backupTool,
  toolSpec({
    name: 'management.reset_preview',
    description: '查清空数量：一键清空前用，先把会删多少条数据告诉用户，不删东西。',
    risk: 'read',
    schema: resetPreviewSchema,
  }),
];

const GIGABYTE = 1e9;
const SECONDS_PER_MINUTE = 60;
/** 最近的备份、完整性检查的结果最多列几条 */
const SHOW_MAX = 5;
/** 保留一位小数 */
const TENTHS = 10;
const oneDecimal = (n: number) => Math.round(n * TENTHS) / TENTHS;
const megabytes = (bytes: number) => oneDecimal(bytes / MIB);

export type BackupSettings = {
  dataDir: string;
  backupRoot: string;
  extraFiles?: Record<string, string>;
};
/** 这些工具要用的东西，AssistantExtraTools（extra-tools.ts）满足它；backingUp 是“正在备份”的标记，由 systemBackup 改写。 */
export type SystemDeps = {
  store: Store;
  backup: BackupSettings;
  imports: { status(): { workspaces: unknown[] } };
  backingUp: boolean;
};
/** management.reset_preview：args 是注册表按定义校验过的，这里按同一份结构取类型 */
export function resetPreview(tools: SystemDeps, args: unknown, actor: Actor) {
  const v = resetPreviewSchema.parse(args);
  const reset = new BusinessReset(tools.store);
  const preview = reset.preview(v.scope, actor);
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
    workspaces: v.scope === 'business' ? undefined : tools.imports.status().workspaces.length,
    message: '这只是预览，什么都没删。',
  };
}
const RECORD_MODULES = ['基础', '采购库存', '收件箱', '客户产品订单'] as const;
/**
 * 主要记录数：由各模块登记显示顺序，沿用一键清空预览用的计数函数。
 * 助手不直接数别的模块的表；会话数是助手自己的表。
 */
function recordCounts(store: Store): Record<string, number> {
  const counted = resetParticipants(RECORD_MODULES, ['财务'])
    .flatMap(({ tables }) => Object.entries(tables).flatMap(([table, rule]) => rule.systemStatusRank === undefined
      ? [] : [{ table, rank: rule.systemStatusRank, rule }]))
    .sort((a, b) => a.rank - b.rank);
  return {
    ...Object.fromEntries(counted.map(({ table, rule }) => [table, rule.count(store.db)])),
    assistant_threads: countRows(store.db, 'SELECT COUNT(*) AS n FROM assistant_threads'),
  };
}
function backups(tools: SystemDeps) {
  const root = tools.backup.backupRoot;
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^(?:auto|full)-/.test(e.name) && !e.name.endsWith('.partial'))
    .map((e) => {
      const dir = join(root, e.name);
      let bytes: number | null = null;
      try {
        bytes = readBackupManifest(dir).files.reduce((n, f) => n + f.bytes, 0);
      } catch {
        /* 清单读不了也要列出来，体积留空 */
      }
      return {
        name: e.name,
        kind: e.name.startsWith('auto-') ? '每日自动' : '手动',
        at: statSync(dir).mtime.toISOString(),
        megabytes: bytes === null ? null : megabytes(bytes),
      };
    })
    .sort((a, b) => b.at.localeCompare(a.at));
}
/** 业务库所在磁盘的剩余和总量（GB）；内存库或读不到时 null */
function diskOf(path: string) {
  if (path === ':memory:') return null;
  try {
    const s = statfsSync(dirname(path)),
      gb = (blocks: number) => oneDecimal((blocks * s.bsize) / GIGABYTE);
    return { freeGigabytes: gb(s.bavail), totalGigabytes: gb(s.blocks) };
  } catch {
    return null;
  }
}
/** system.status */
export function systemStatus(tools: SystemDeps) {
  const db = tools.store.db;
  const list = backups(tools);
  return {
    version: APP_VERSION,
    uptimeMinutes: Math.round(process.uptime() / SECONDS_PER_MINUTE),
    disk: diskOf(tools.store.path),
    databaseMegabytes:
      tools.store.path === ':memory:' || !existsSync(tools.store.path)
        ? null
        : megabytes(statSync(tools.store.path).size),
    schemaVersion: currentSchemaVersion(db),
    records: recordCounts(tools.store),
    backups: { total: list.length, latest: list.slice(0, SHOW_MAX) },
  };
}
const integrityRow = z.object({ integrity_check: z.string() });
/** 负库存和没定客户的产品最多各列几个 */
const NEGATIVE_SHOWN = 20;
const UNASSIGNED_SHOWN = 20;
/** 库存一致性核对每项最多列几处 */
const INVENTORY_SHOWN = 20;
function unassignedNote(item: { name: string; orderedCustomers: string[] }) {
  if (item.orderedCustomers.length > 1) return item.name + '（给 ' + item.orderedCustomers.join('、') + ' 下过单）';
  if (item.orderedCustomers.length === 1) return item.name + '（给 ' + item.orderedCustomers[0] + ' 下过单）';
  return item.name + '（没下过单）';
}
/** 库存核对一项的结果：总共几处，前几处的说法 */
type Finding = { total: number; items: string[] };
/**
 * 内容读不出来的记录：单据和采购退货（单据流转）、采购明细、库存品、订货单的到货安排（采购库存）是列表和汇总里略过的；
 * 财务读不出来、没同步进财务的来源（财务）另报，和前面同一张的只报一次。各主人逐条现读库里的内容：改好就不再报，
 * 重启后照样查得出来（列表略过时记的出错记录只是当时的，不按它报）。每项只列前 INVENTORY_SHOWN 条、另给总数。
 */
function unreadableRecords(store: Store, documents: readonly string[]): Finding {
  const listed = [...documents, ...operationsForAssistant.unreadableRecords(store)];
  const unsynced = financeForAssistant.unreadableSources(store.db).filter((name) => !listed.includes(name));
  const said = [
    ...listed.map((name) => name + '读不出来，列表和汇总里先略过了，请联系维护人员在库里改好'),
    ...unsynced.map((name) => name + '财务读不出来，没有同步进财务，请联系维护人员在库里改好'),
  ];
  return { total: said.length, items: said.slice(0, INVENTORY_SHOWN) };
}
/** system.check */
export function systemCheck(tools: SystemDeps) {
  const db = tools.store.db;
  const integrity = many(db, integrityRow, 'PRAGMA integrity_check').map((r) => r.integrity_check);
  const brokenLinks = countRows(db, 'SELECT COUNT(*) FROM pragma_foreign_key_check');
  const negative = negativeStock(tools.store, NEGATIVE_SHOWN);
  const unassigned = unassignedProducts(tools.store, UNASSIGNED_SHOWN);
  // 库存数量核对（单据流转）和账面价值对比（财务）各交出全部说法，这里每项只列前 INVENTORY_SHOWN 条、另给总数。
  // 账面价值那边没比全的原因（bookUnfinished，比如有没记账的存货凭证）只在说明里提一句，不算问题
  const { bookUnfinished, ...book } = financeForAssistant.inventoryBook(tools.store);
  const { unreadableDocuments, ...flowInventory } = flowReads.inventoryConsistency(tools.store);
  const inventory = Object.entries({ ...flowInventory, ...book }).map(
    ([key, items]): [string, Finding] => [key, { total: items.length, items: items.slice(0, INVENTORY_SHOWN) }],
  );
  const sourceScan = financeForAssistant.sourceScan(db);
  const unreadable = unreadableRecords(tools.store, unreadableDocuments);
  const problems = [
    ...(integrity.length === 1 && integrity[0] === 'ok' ? [] : ['数据库完整性检查没通过']),
    ...(brokenLinks ? [brokenLinks + ' 处关联断开'] : []),
    ...negative.map((n) => n.name + ' 库存为负：' + n.units / UNITS_PER_QUANTITY + ' ' + n.unit),
    ...inventory.flatMap(([, f]) => f.items),
    ...(sourceScan.length ? ['财务同步单据时漏看了这几张，已重新全部核对：' + sourceScan.join('、')] : []),
    ...unreadable.items,
  ];
  const notShown = [...inventory.map(([, f]) => f), unreadable].reduce((n, f) => n + f.total - f.items.length, 0);
  const baseMessage = problems.length
    ? '发现 ' + (problems.length + notShown) + ' 个问题' + (notShown ? '，库存核对和读不出来的记录每项只列前 ' + INVENTORY_SHOWN + ' 个' : '') + '。'
    : '数据库正常，没有发现问题。';
  const bookNote = bookUnfinished.length ? baseMessage + ' ' + bookUnfinished[0] + '。' : baseMessage;
  return {
    healthy: !problems.length,
    integrity: integrity.slice(0, SHOW_MAX),
    brokenLinks,
    negativeStock: negative.length,
    inventory: Object.fromEntries(inventory.map(([key, f]) => [key, f.total])),
    unreadable: unreadable.total,
    unassignedProducts: {
      total: unassigned.total,
      items: unassigned.shown.map((item) => ({ ...item, summary: unassignedNote(item) })),
    },
    problems,
    message: unassigned.total
      ? bookNote + ' 另有 ' + unassigned.total + ' 个产品还没定所属客户，可在产品页确认。'
      : bookNote,
  };
}
/** system.backup */
export async function systemBackup(tools: SystemDeps, ctx: { check: () => Actor }) {
  const actor = ctx.check();
  if (tools.backingUp) throw new AppError('已经有一个备份在进行中。', 409);
  tools.backingUp = true;
  try {
    const result = await createFullBackup({ ...tools.backup, prefix: 'full' });
    audit(tools.store, actor, {
      action: 'full-backup',
      entity: 'system',
      id: null,
      document: { files: result.files, bytes: result.bytes },
    });
    return {
      name: result.dir.split(/[\\/]/).pop(),
      files: result.files,
      megabytes: megabytes(result.bytes),
      verified: true,
      message: '完整备份已生成，共 ' + result.files + ' 个文件。',
    };
  } finally {
    tools.backingUp = false;
  }
}
