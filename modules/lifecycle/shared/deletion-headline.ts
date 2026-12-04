/**
 * 删除确认的那一句话（“删除供应商和它的 2 张采购单、1 张到货单”）和它用到的清单规则，只写这一份：
 * 页面删除窗口、助手核对区的按钮（modules/lifecycle/web/deletion-impact.ts）和助手删除卡片的标题
 * （modules/assistant/server/tools/records-lifecycle.ts）都用这里，数字都是同一份删除预览列出的条数。叫法在 deletion-words.ts。
 */
import { deletionWords, type DeletionDisplay } from './deletion-words.js';

/** 删除预览影响清单里的一行（服务器 DatabaseMaintenanceService.preview 给的） */
export type DeletionImpactRow = {
  table: string;
  id?: unknown;
  name: string;
  action: string;
  kind?: string;
  fields?: string[];
  direction?: 'in' | 'out';
  partOf?: string;
  keptBatch?: string;
  removedMovements?: 'in' | 'out' | 'both';
};

/** 按出现顺序数每一类有几条：[叫法, { 条数, 量词 }] */
function tally(rows: DeletionImpactRow[], labelOf: (r: DeletionImpactRow) => string, measure: (table: string) => string) {
  const counts = new Map<string, { count: number; measure: string }>();
  for (const r of rows) {
    const label = labelOf(r);
    const entry = counts.get(label) ?? { count: 0, measure: measure(r.table) };
    entry.count++;
    counts.set(label, entry);
  }
  return [...counts];
}

function compareHeadlineRows(display: DeletionDisplay, a: DeletionImpactRow, b: DeletionImpactRow) {
  const rankA = display.tables[a.table]?.headlineRank ?? Infinity;
  const rankB = display.tables[b.table]?.headlineRank ?? Infinity;
  if (rankA !== rankB) return rankA - rankB;
  const rankOfKind = (row: DeletionImpactRow) => Math.max(display.documentOrder.indexOf(row.kind ?? ''), 0);
  return rankOfKind(a) - rankOfKind(b);
}

/**
 * 删除确认的标题和主按钮：删的是什么，连带删掉几张什么单据，数字就是删除预览列出的条数（不自己数）。
 * 例：“删除供应商和它的 12 张采购单、8 张到货单”。label 是单条删除时这条记录的单号或名字（助手卡片标题带上，
 * “删除供应商 虚构纸业和它的……”）。alarming：会删到库存流水、连带删到单据，或选中的单据已经生效，
 * 这时主按钮用警示样式、默认焦点放在“取消”。
 */
function deletionHeadline(
  display: DeletionDisplay,
  helpers: ReturnType<typeof deletionWords> & {
    deletionModuleTable(module: string): string;
    deletionListedRow(row: DeletionImpactRow): boolean;
    deletionTally(rows: DeletionImpactRow[]): ReturnType<typeof tally>;
  },
  request: { module: string; rows: { id?: unknown; status?: unknown }[]; impact: DeletionImpactRow[]; label?: string },
) {
  const { deletionModuleTable, deletionListedRow, deletionTally, deletionMeasure } = helpers;
  const { module, rows, impact, label } = request;
  const selectedTable = deletionModuleTable(module),
    ids = new Set(rows.map((r) => r.id));
  const own = (r: DeletionImpactRow) =>
    r.table === selectedTable && (r.table !== display.documentTable || r.kind === module) && ids.has(r.id);
  const deleted = impact.filter((r) => r.action === 'delete' && deletionListedRow(r));
  const extra = deleted
    .filter((r) => !own(r) && !display.tables[r.table]?.omitFromHeadline)
    .sort((a, b) => compareHeadlineRows(display, a, b));
  const selectionLabel = display.tables[module]?.selectionLabel;
  const noun = selectionLabel?.([...new Set(deleted.filter(own).map((r) => String(r.kind ?? '')))])
    || display.recordNames[module] || '记录';
  const head =
    rows.length === 1
      ? '删除' + noun + (label ? ' ' + label : '')
      : '删除 ' + rows.length + ' ' + deletionMeasure(selectedTable) + noun;
  const title = extra.length
    ? head +
      '和' +
      (rows.length === 1 ? '它' : '它们') +
      '的 ' +
      deletionTally(extra)
        .map(([name, t]) => t.count + ' ' + t.measure + name)
        .join('、')
    : head;
  // 预览不带连带单据的状态，连带删到订单、采购单、单据就按可能已确认处理
  const alarming =
    impact.some((r) => r.action === 'delete' && display.tables[r.table]?.omitFromHeadline && display.tables[r.table]?.alarming) ||
    extra.some((r) => display.tables[r.table]?.alarming) ||
    (selectedTable === display.documentTable && rows.some((r) => r.status !== display.draftStatus));
  return { title, alarming };
}

export function deletionDisplay(display: DeletionDisplay) {
  const words = deletionWords(display);
  const deletionInternalTables = new Set(Object.keys(display.tables).filter((table) => display.tables[table].internal));
  const deletionSummaryLabel = (r: DeletionImpactRow) => display.tables[r.table]?.summaryLabel?.(r.direction) ?? words.deletionTableLabel(r);
  const helpers = {
    ...words,
    deletionModuleTable: (module: string) => words.deletesDocuments(module) ? display.documentTable : module,
    deletionListedRow: (r: DeletionImpactRow) => !deletionInternalTables.has(r.table) && !r.partOf,
    deletionTally: (rows: DeletionImpactRow[]) => tally(rows, deletionSummaryLabel, words.deletionMeasure),
  };
  return {
    ...helpers,
    documentTable: display.documentTable,
    deletionInternalTables,
    deletionSummaryLabel,
    deletionHeadline: (module: string, rows: { id?: unknown; status?: unknown }[], impact: DeletionImpactRow[], label?: string) =>
      deletionHeadline(display, helpers, { module, rows, impact, label }),
  };
}
