import { deletionBusiness } from '../shared/deletion-business.js';
import { type DeletionImpactRow } from '../shared/index.js';

/**
 * 删除影响清单怎么给人看（页面删除窗口和助手的删除确认卡片共用，组件在 DeletionImpact.tsx）。
 * 只按删除预览给的数据排版：每行的表、单据类型、名字、删还是解除关联、解除的是哪种关联，
 * 以及服务器补的只读显示标记（不进删除范围摘要）：
 * - direction：库存流水是入库还是出库；
 * - partOf：这一行并进哪条业务记录、不单列（单号就是被删采购单号的订货单、订货单里的成员行并进采购单；
 *   到货单也在清单里的“到货记录”并进到货单）；
 * - keptBatch：订货单里去掉的那张采购单所在的订货单号，订货单没被整张删掉时要列“订货单 DG-… 保留，去掉这张采购单”；
 *   订货单这一行本身（到货安排去掉只属于这张采购单的行、版本号加一）也带它，并进那一条；
 * - removedMovements：保留下来的单据去掉的是哪种流水（入库、出库、两种都有），右边按它说“去掉已删的入库流水”。
 */
type ImpactRow = DeletionImpactRow;
export type DeletionPlanView = {
  impact?: ImpactRow[];
  selection?: { module?: string; items?: readonly { id?: unknown }[] };
};


/**
 * 表主人可以按选中记录的种类提供叫法。selected 时只看选中的记录。
 */
function selectionName(plan: DeletionPlanView, table: string, selected: boolean) {
  const label = deletionBusiness().deletionSelectionLabel(table);
  if (!label) return undefined;
  const ids = new Set((plan.selection?.items || []).map((i) => i.id));
  const kinds = (plan.impact || [])
    .filter(
      (r) => r.table === table && r.action === 'delete' && (!selected || ids.has(r.id)),
    )
    .map((r) => String(r.kind ?? ''));
  return label([...new Set(kinds)]);
}

/** 删的是什么：用在“不再挂这张采购单”里。选中的是这一类时说“这张…”，否则说“删掉的…” */
function target(plan: DeletionPlanView, table: string, kind?: string) {
  const module = plan.selection?.module,
    count = plan.selection?.items?.length || 0;
  const business = deletionBusiness();
  const selectedTable = module && business.deletionModuleTable(module);
  const selected = selectedTable === table && (table !== business.documentTable || module === kind);
  const name =
    table === business.documentTable
      ? (kind && business.deletesDocuments(kind) ? business.deletionTableLabel({ table, kind }) : '单据')
      : selectionName(plan, table, selected) ?? business.deletionTableLabel({ table });
  if (selected && count === 1) return '这' + deletionBusiness().deletionMeasure(table) + name;
  if (selected) return '这些' + name;
  return '删掉的' + name;
}

/** 解除关联的一行：保留下来，右边写不再关联什么（按解除的字段说） */
function keptNote(plan: DeletionPlanView, r: ImpactRow) {
  const { deletionFieldNote } = deletionBusiness();
  const phrases = (r.fields || []).map((field) =>
    deletionFieldNote(field, r, (table, kind) => target(plan, table, kind)) ?? '去掉单据里对删掉记录的引用');
  const unique = [...new Set(phrases)];
  return '保留，' + (unique.length ? unique.join('，') : '只解除关联');
}

/** 已经用一行概括的成员和主记录不再计入末尾的内部关联条数。 */
function groupedRows(plan: DeletionPlanView) {
  const { deletionKeptGroup, deletionKeepsGroupHeader } = deletionBusiness();
  type Group = NonNullable<ReturnType<typeof deletionKeptGroup>>;
  const summaries = new Map<string, { group: Group; name: string; count: number }>();
  let surfaced = 0;
  for (const row of plan.impact ?? []) {
    const name = row.keptBatch;
    if (!name) continue;
    const group = deletionKeptGroup(row.table);
    if (group && row.action === 'delete') {
      const key = JSON.stringify([row.table, name]);
      const entry = summaries.get(key) ?? { group, name, count: 0 };
      entry.count++;
      summaries.set(key, entry);
      surfaced++;
    }
    if (deletionKeepsGroupHeader(row.table) && row.action !== 'delete') surfaced++;
  }
  const lines = [...summaries.values()].map(({ group, name, count }): ImpactLine => ({
    kind: group.label,
    name,
    note: group.note(target(plan, group.target), count),
  }));
  return { lines, surfaced };
}

export type ImpactLine = { kind: string; name: string; note: string };
type ImpactView = {
  summary: string;
  deleted: ImpactLine[];
  kept: ImpactLine[];
  /** 不逐条列出的内部关联条数 */
  hidden: number;
};


/**
 * 删除影响清单的版式：顶部一句按类别汇总，下面逐条列会删除的、保留只解除关联的，末尾说另有几条内部关联。
 * 汇总里的数字就是逐条列出的条数（“会删除 N”的 N 只数用户认识的记录）。
 */
export function deletionImpactView(plan: DeletionPlanView): ImpactView {
  const impact = plan.impact || [];
  const {
    deletionListedRow: listedRow, deletionSummaryLabel: summaryLabel, deletionTally: tally, deletionDeletedNote,
  } = deletionBusiness();
  const listed = impact.filter(listedRow);
  const deletedRows = listed.filter((r) => r.action === 'delete'),
    keptRows = listed.filter((r) => r.action !== 'delete');
  // 左边的叫法和汇总一致：流水按方向叫“入库流水 / 出库流水”
  const line = (r: ImpactRow, note: string): ImpactLine => ({
    kind: summaryLabel(r),
    name: r.name,
    note,
  });
  const deleted = deletedRows.map((r) => line(r, deletionDeletedNote(r.table))),
    keptLines = keptRows.map((r) => line(r, keptNote(plan, r))),
    groups = groupedRows(plan);
  const parts: string[] = [];
  if (deletedRows.length)
    parts.push(
      '将删除 ' +
        tally(deletedRows)
          .map(([label, t]) => t.count + ' ' + t.measure + label)
          .join('、'),
    );
  if (keptRows.length) {
    const notes = [...new Set(keptLines.map((k) => k.note))];
    parts.push(
      tally(keptRows)
        .map(([label, t]) => label + ' ' + t.count + ' ' + t.measure)
        .join('、') +
        // 都是同一种解除时直接说是什么；不一样的看下面逐条
        (notes.length === 1 ? notes[0] : '保留，只解除和删掉记录的关联（见下）'),
    );
  }
  // 订货单还留着、只是去掉了这张采购单：汇总里也说出来（“订货单 DG-… 保留，去掉这张采购单”）
  for (const group of groups.lines) parts.push(group.kind + ' ' + group.name + ' ' + group.note.replace(/（.*）$/, ''));
  const kept = [...keptLines, ...groups.lines];
  return {
    summary: parts.length ? parts.join('；') + '。' : '',
    deleted,
    kept,
    hidden: impact.length - listed.length - groups.surfaced,
  };
}

/**
 * 删完以后页面提示的那句（不带句号，调用方再接库存怎么处理）：说清删了谁、连带删了几条。
 * 连带的条数和清单“会删除 N”同一个口径（只数用户认识的记录），减去选中的这几条。
 */
export function deletionDoneMessage(
  module: string,
  rows: readonly { id?: unknown; number?: unknown; name?: unknown }[],
  impact: ImpactRow[],
) {
  const { deletionMeasure: measure, deletionModuleTable } = deletionBusiness();
  const listed = deletionImpactView({ impact, selection: { module, items: rows } }).deleted.length;
  const extra = Math.max(0, listed - rows.length);
  const noun = selectionName({ impact }, deletionModuleTable(module), false) ?? (deletionBusiness().recordNames[module] || '记录');
  const one = rows.length === 1 ? rows[0] : null;
  const head = one
    ? one.number
      ? '已删除' + noun + ' ' + String(one.number)
      : one.name
        ? '已删除' + noun + '“' + String(one.name) + '”'
        : '已删除这' + measure(deletionModuleTable(module)) + noun
    : '已删除 ' + rows.length + ' ' + measure(deletionModuleTable(module)) + noun;
  return head + (extra ? '，连带 ' + extra + ' 条记录一起删除' : '');
}
