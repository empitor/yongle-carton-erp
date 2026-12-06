import type { z } from 'zod';
import { type DeletionGraph, type DeletionRow as Row, textOf } from '../../core/server/index.js';
import { deletionBusiness } from '../shared/deletion-business.js';
import { impactRowSchema } from '../shared/deletion-request.js';
import type { InventoryEffectInput } from './deletion-summary.js';
import { inventoryDeletion } from './inventory-deletion.js';
import { deletionLabel, registeredDeletion } from './registered-deletion.js';
import { impactDisplay } from './impact-display.js';

/*
 * 删除预览里给人看的部分（只读，不进范围摘要、不参与删除）：影响清单每一行叫什么、怎么并排显示，
 * 和“库存怎么变”那段话要的数（文字在 deletion-summary.ts 拼）。删除范围由 deletion-plan.ts 的 planDeletion 定。
 */

type ImpactRow = z.infer<typeof impactRowSchema>;

type Deletion = { table: string; row: Row };
/** 只解除关联的一行：value 是要改的列和新值 */
type Update = { table: string; row: Row; value: Record<string, unknown> };
/** 表、rowid、列到本次解除的关联名称。 */
export type RelatedFields = Map<string, Map<number, Map<string, Set<string>>>>;

/** 清单里一行的编号：有 id 列用它，没有的（关联表）用 rowid */
function rowId(r: Row): number | string {
  const id: unknown = r.id;
  return typeof id === 'number' || typeof id === 'string' ? id : r.__rowid;
}
/** 单据种类的叫法（“到货记录”……），不是单据种类的叫“单据” */
function flowName(kind: unknown) {
  const { flowKinds, flowNames } = deletionBusiness();
  const known = flowKinds.find((k) => k === kind);
  return known ? flowNames[known] : '单据';
}
/** 选了哪些（modules/lifecycle/shared/deletion-request.ts 的 deletionSelection 解析后的样子），这里只用到这两项 */
type DeletionSelection = { items: { id: number }[] };

/**
 * 影响清单：显示要删或只解除关联的每一行。表主人提供列上具体解除的关联名时，清单显示这些名称。
 */
export function impactList(
  g: Pick<DeletionGraph, 'byId' | 'gone'>,
  deletions: Deletion[],
  updates: Update[],
  relatedFields: RelatedFields,
): ImpactRow[] {
  // 影响清单里每行叫什么：单号、名称，没有的按表的主人登记的叫法（库存流水是“哪种货 出/入 多少”）。
  // 都没有的不拿内部编号（flow-1-1、自增号）充数，写“没有单号”；新表要在主人的 deletion.ts 登记叫法
  const label = (t: string, r: Row) =>
    textOf(r.number) || textOf(r.name) || deletionLabel(t, r, g) || '没有单号';
  const deleted = new Map<string, Row[]>();
  for (const { table, row } of deletions) {
    const rows = deleted.get(table);
    if (rows) rows.push(row);
    else deleted.set(table, [row]);
  }
  const context = { ...g, deleted: (table: string) => deleted.get(table) ?? [] };
  return [
    ...deletions.filter(({ table }) => registeredDeletion.listed(table)).map(({ table: t, row: r }): ImpactRow => ({
      table: t,
      id: rowId(r),
      name: label(t, r),
      action: 'delete',
      kind: textOf(r.kind),
      ...impactDisplay(t, r, 'delete', context),
    })),
    ...updates.filter(({ table }) => registeredDeletion.listed(table)).map(({ table: t, row: r, value }): ImpactRow => {
      const byColumn = relatedFields.get(t)?.get(r.__rowid);
      return {
        table: t,
        id: rowId(r),
        name: label(t, r),
        action: 'detach',
        // 和会删除的一样带上单据类型：界面按它叫“到货单”“生产任务”，不笼统写“业务单据”
        kind: textOf(r.kind),
        ...impactDisplay(t, r, 'detach', context),
        fields: [...new Set(Object.keys(value).flatMap((column) => [...(byColumn?.get(column) ?? [column])]))],
      };
    }),
  ];
}

/**
 * 预览里“库存怎么变”那段话要的数（只读，只用来写说明，见 deletion-summary.ts）：
 * 被删库存品自己的流水（own）、按库存处理方式处理的流水（choice，来自哪些被删的单据）、只解除关联保留的流水（kept）。
 * choice 的笔数和规划时数的 inventoryChoice 是同一批：一起删时是被删流水里不属于被删库存品的，
 * 保留时是改了来源（source_kind）的那些。
 */
export function inventoryFigures(
  selection: DeletionSelection,
  table: string,
  deletions: Deletion[],
  updates: Update[],
  graph: Pick<DeletionGraph, 'ids' | 'byId' | 'rows' | 'policy'>,
): Omit<InventoryEffectInput, 'module' | 'count' | 'policy'> {
  const { documentTable, movementSource, flowKinds, flowEntity, inventoryDocuments } = deletionBusiness();
  const ids = selection.items.map((i) => i.id);
  const { choiceSources, ...figures } = inventoryDeletion().figures({ table, selected: ids, deletions, updates, graph });
  const selected = new Set(table === documentTable ? ids : []);
  let selectedHit = false;
  const docs = new Map<string, { measure: string; ids: Set<number> }>();
  const add = (name: string, measure: string, id: number) => {
    const entry = docs.get(name) ?? { measure, ids: new Set<number>() };
    entry.ids.add(id);
    docs.set(name, entry);
  };
  for (const { kind, id } of choiceSources) {
    if (kind === movementSource.purchaseReturn) add('采购退货', '笔', id);
    else if (selected.has(id)) selectedHit = true;
    else {
      const docKind: unknown =
        kind === movementSource.reversal
          ? inventoryDocuments.kindOf(graph.byId(documentTable).get(id))
          : flowKinds.find((k) => flowEntity(k) === kind);
      add(flowName(docKind), '张', id);
    }
  }
  const keptDocs = new Map<string, number>();
  if (figures.kept)
    for (const u of updates)
      if (u.table === documentTable && inventoryDocuments.countsWhenKept(u.row)) {
        const name = flowName(inventoryDocuments.kindOf(u.row));
        keptDocs.set(name, (keptDocs.get(name) || 0) + 1);
      }
  return {
    ...figures,
    choiceDocs: {
      selected: selectedHit,
      others: [...docs].map(([name, d]) => ({ name, count: d.ids.size, measure: d.measure })),
    },
    keptDocs: [...keptDocs].map(([name, count]) => ({ name, count })),
  };
}
