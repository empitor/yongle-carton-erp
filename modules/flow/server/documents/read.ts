import { rows } from '../../schema/rows.js';
import { z } from 'zod';
import { type Store } from '../../../core/server/index.js';
import { exists, many, one, parseStoredJson, storedData } from '../../../core/server/index.js';
import { quantityString, quantityText, quantityUnits } from '../../../core/shared/index.js';
import { flowKinds, type FlowKind } from '../../shared/index.js';
import { flowDocNames, flowEntity, type FlowDocument, type FlowDocView, type FlowRow } from '../../shared/index.js';
import { flowDocumentSchema } from './document-schema.js';
import { fail } from './base.js';

/** 任务视图里的进度：已核对入库、已登记待入库的数量文本和百分比（先乘后除、整数运算：29/100 不能因浮点算成 28%） */
function taskProgress(quantity: string, completedUnits: number, waitingUnits: number) {
  return {
    completed: quantityString(completedUnits),
    pendingCompleted: quantityString(waitingUnits),
    progress: Math.min(100, Math.floor((completedUnits * 100) / quantityUnits(quantity))),
  };
}

/*
 * 读单据：把 flow_documents 的一行组装成单据视图（生产任务带上完工进度），
 * 列表按主键或条件批量读，单张按主键读。只读，不写库。单据流转读库里的单据内容都走这里的 storedContent。
 * 内容读不出来的：列表在只给人看的列表、汇总里（core 的 storedData.skipUnreadable 包住的，如今日、经营概况）跳过那一张、
 * 待记出错记录；别处（写入、写入前的校验、单张）照常报错。
 */

type DocumentRow = z.output<typeof rows.flow_documents>;
/** 读一张单据的整行：种类按单据种类读（和 document-lookups.ts 的版本号一样），不认识的种类报错 */
const kindedRow = rows.flow_documents.extend({ kind: z.enum(flowKinds) });
type Production = { date: string; good: number };

/** 读内容要的列：编号、单号（对不上时说清是哪张）和内容；不知道种类的另带 kind */
type ContentRow = Pick<DocumentRow, 'id' | 'number' | 'document'>;
const storedRow = kindedRow.pick({ id: true, number: true, kind: true, status: true, document: true });
/**
 * 完工单里算完工进度要的两项（挂的生产任务、合格数），在 SQL 里取出来，不解析整张单据：
 * 任务列表、今日页每次都要把全部完工单过一遍，只做合计。
 */
const goodRow = rows.flow_documents.pick({ date: true }).extend({ taskId: z.number().int().positive().nullable(), goodQuantity: quantityText });
const goodColumns = "date,json_extract(document,'$.taskId') AS taskId,json_extract(document,'$.goodQuantity') AS goodQuantity";
/** 待入库的另带单据编号：按编号查归档（waitingGood） */
const waitingRow = goodRow.extend(rows.flow_documents.pick({ id: true }).shape);
/** 只看挂在这几张生产任务上的完工单（flow_refs.task_id 索引） */
const refsOnTasks = 'id IN (SELECT document_id FROM flow_refs WHERE task_id IN (SELECT value FROM json_each(?)))';
const onTasks = ' AND ' + refsOnTasks;

/**
 * 单据流转读库里单据内容只走这里：按种类核对（document-schema.ts 的 flowDocumentSchema，结构在 modules/flow/shared/flow-document.ts）。写入时核对过，正常不会对不上；
 * 对不上是库里的数据坏了，parseStoredJson 报服务端错误（500、记日志），说明里写明是哪张单据。
 */
export function storedContent<K extends FlowKind>(kind: K, row: ContentRow): FlowDocument<K> {
  const where = 'flow_documents.document（单据 ' + row.id + '，单号 ' + row.number + '，' + flowDocNames[kind] + '）';
  return parseStoredJson(flowDocumentSchema(kind), row.document, where);
}
const kindSchema = z.enum(flowKinds);
/** 这一行的单据内容（带种类）：种类按行上的 kind 列 */
export const documentOf = (r: ContentRow & Pick<DocumentRow, 'kind'>): FlowDocument => storedContent(kindSchema.parse(r.kind), r);

/**
 * 按编号读几张单据库里那份内容（不是视图），带上行上的状态；查不到的不在结果里，按编号排。
 * 单据流转按编号读单据内容都走这一句（单张的 storedDocument、删除后重算订单、完工核对、到货关联的采购单）。
 */
export function storedDocuments(store: Store, ids: readonly number[]) {
  return many(
    store.db,
    storedRow,
    'SELECT id,number,kind,status,document FROM flow_documents WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id',
    JSON.stringify(ids),
  ).map((r) => ({ id: r.id, status: r.status, document: documentOf(r) }));
}

/**
 * 库里存的那份单据内容（不是视图）：在它上面改了再整份写回（document-store.ts）。
 * 给了 kind 就只认这一种（种类不对按不存在报）。
 */
export function storedDocument<K extends FlowKind>(store: Store, id: number, kind: K): FlowDocument<K>;
export function storedDocument(store: Store, id: number): FlowDocument;
export function storedDocument(store: Store, id: number, kind?: FlowKind): FlowDocument {
  const found = storedDocuments(store, [id])[0];
  if (!found || (kind !== undefined && found.document.kind !== kind)) return fail('业务单据不存在。', 404);
  return found.document;
}

/** 生产任务视图的派生字段：开工、完工日期和完工进度 */
function taskView(doc: FlowDocument<'task'>, row: FlowRow, production: Production[], started: boolean, waiting: number): FlowDocView<'task'> {
  const completed = production.reduce((n, p) => n + p.good, 0),
    dates = production.map((p) => p.date).sort();
  return {
    ...doc,
    ...row,
    actualDate: null,
    hasProduction: started,
    actualStartDate: dates[0] || null,
    actualCompletionDate: completed >= quantityUnits(doc.quantity) ? dates.at(-1) || null : null,
    ...taskProgress(doc.quantity, completed, waiting),
  };
}

/**
 * started：生产任务已经有完工登记（含待入库的），这时不能再改任务。
 * waiting：已登记、还在等核对入库的完工单（没归档的）良品合计，千分整数；登记完工窗口的“还差”和默认合格数扣掉它。
 */
function view(r: DocumentRow, production: Production[], archived: boolean, started = false, waiting = 0): FlowDocView {
  const doc = documentOf(r);
  const row: FlowRow = {
    id: r.id,
    number: r.number,
    date: r.date,
    status: r.status,
    version: r.version,
    actorName: r.actor_name,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    archived,
  };
  switch (doc.kind) {
    case 'task':
      return taskView(doc, row, production, started, waiting);
    case 'delivery':
      return { ...doc, ...row, actualDate: row.status === 'confirmed' ? row.date : null };
    case 'arrival':
    case 'production':
      return { ...doc, ...row };
  }
}
/**
 * 已确认完工按任务汇总（完工日期、合格数，千分整数）。
 * 传 taskIds 时只读挂在这些任务上的完工（按 flow_refs.task_id 找），结果与全量汇总里这些任务的部分相同；
 * writing 是正在写的那张完工单（它的关联行还没跟着内容重写），另按编号带上，按它现在的内容归到任务。
 * 生产任务完工进度缓存（task-progress.ts）也按它合计，和任务视图的完工进度同一个口径。
 */
export function confirmedProduction(store: Store, taskIds?: readonly number[], writing?: number) {
  const groups = new Map<number, Production[]>();
  if (taskIds && !taskIds.length) return groups;
  const narrowed = writing === undefined ? onTasks : ' AND (id=? OR ' + refsOnTasks + ')';
  for (const row of many(
    store.db,
    goodRow,
    'SELECT ' + goodColumns + " FROM flow_documents WHERE kind='production' AND status='confirmed'" + (taskIds ? narrowed : ''),
    ...(taskIds && writing !== undefined ? [writing] : []),
    ...(taskIds ? [JSON.stringify(taskIds)] : []),
  )) {
    if (row.taskId == null) continue;
    const group = groups.get(row.taskId) || [];
    group.push({ date: row.date, good: quantityUnits(row.goodQuantity) });
    groups.set(row.taskId, group);
  }
  return groups;
}
/**
 * 生产任务已登记、还在等核对入库的完工单（待入库、没归档的）良品合计，按任务编号，千分整数。
 * 传 taskIds 时只读挂在这些任务上的（flow_refs.task_id 索引），不传读全部待入库完工单。
 * 登记完工的剩余量（batch-completion）、任务视图的 pendingCompleted、单张完工的超计划提示都用它，同一口径。
 * excludeId：不算这一张（单张完工保存、核对入库时，这张自己还是待入库，不能重复算）。
 */
export function waitingGood(store: Store, taskIds?: readonly number[], excludeId?: number) {
  const sums = new Map<number, number>();
  if (taskIds && !taskIds.length) return sums;
  const found = many(
    store.db,
    waitingRow,
    'SELECT id,' + goodColumns + " FROM flow_documents WHERE kind='production' AND status='draft'" +
      (taskIds ? onTasks : '') +
      (excludeId === undefined ? '' : ' AND id<>?'),
    ...(taskIds ? [JSON.stringify(taskIds)] : []),
    ...(excludeId === undefined ? [] : [excludeId]),
  );
  // 归档的按读到的这几张查（不读全部归档完工单编号，归档多了也不变慢）
  const archived = store.archivedAmong(flowEntity('production'), found.map((row) => row.id));
  for (const row of found) {
    if (row.taskId == null || archived.has(row.id)) continue;
    sums.set(row.taskId, (sums.get(row.taskId) || 0) + quantityUnits(row.goodQuantity));
  }
  return sums;
}
/** 这一天所在月的 1 号（YYYY-MM-DD） */
const monthStart = (date: string) => date.replace(/\d\d$/, '01');
/** 列表里只留这一种单据（kind 不给就是全部），视图跟着收窄 */
const ofKind =
  <K extends FlowKind>(kind: K | undefined) =>
  (v: FlowDocView): v is FlowDocView<K> =>
    kind === undefined || v.kind === kind;
const startedRow = rows.flow_refs.pick({ task_id: true });
/** 生产任务的完工情况：已入库的完工、待入库的合格数、有完工登记（待入库或已入库）的任务；ids 给了只读这几张任务的 */
function taskFacts(store: Store, taskIds: number[] | undefined) {
  const startedSql =
    "SELECT DISTINCT r.task_id FROM flow_refs r JOIN flow_documents d ON d.id=r.document_id WHERE r.task_id IS NOT NULL AND d.kind='production' AND d.status IN ('draft','confirmed')";
  return {
    production: confirmedProduction(store, taskIds),
    waiting: waitingGood(store, taskIds),
    started: new Set(
      (taskIds
        ? many(store.db, startedRow, startedSql + ' AND r.task_id IN (SELECT value FROM json_each(?))', JSON.stringify(taskIds))
        : many(store.db, startedRow, startedSql)
      ).flatMap((r) => (r.task_id === null ? [] : [r.task_id])),
    ),
  };
}
/**
 * ids：只按主键读这几张单据，排序和视图与全量列表一致（列表批量组装，不全量加载后再筛）。
 * 列表的顺序（日期新的在上，同一天编号大的在上）：单据列表在 SQL 里取一页编号（list-ids.ts 的 pageIds）也按它。
 */
export const listOrder = ' ORDER BY date DESC,id DESC';
const byId = 'id IN (SELECT value FROM json_each(?))';
const workbenchWindow = `id IN (SELECT id FROM flow_documents WHERE kind='delivery' AND status='draft'
  UNION SELECT id FROM flow_documents WHERE kind='delivery' AND status='confirmed' AND date>=?
  UNION SELECT id FROM flow_documents WHERE kind='delivery' AND planned_date=?)`;

/** 今日页用三段索引分别圈状态、业务日期和计划日。 */
function listRows(store: Store, kind?: FlowKind, workbenchDate?: string, ids?: readonly number[]) {
  const db = store.db, wanted = ids === undefined ? null : JSON.stringify(ids);
  if (kind === 'delivery' && workbenchDate) {
    const params = [monthStart(workbenchDate), workbenchDate];
    return wanted === null
      ? many(db, kindedRow, 'SELECT * FROM flow_documents WHERE ' + workbenchWindow + listOrder, ...params)
      : many(db, kindedRow, `SELECT * FROM flow_documents WHERE ${workbenchWindow} AND ${byId}${listOrder}`, ...params, wanted);
  }
  if (wanted !== null)
    return many(db, kindedRow, `SELECT * FROM flow_documents WHERE ${byId} AND (? IS NULL OR kind=?)${listOrder}`, wanted, kind ?? null, kind ?? null);
  return kind
    ? many(db, kindedRow, 'SELECT * FROM flow_documents WHERE kind=?' + listOrder, kind)
    : many(db, kindedRow, 'SELECT * FROM flow_documents' + listOrder);
}

export function list<K extends FlowKind = FlowKind>(
  store: Store,
  kind?: K,
  includeArchived = false,
  workbenchDate?: string,
  ids?: readonly number[],
): FlowDocView<K>[] {
  if (ids && !ids.length) return [];
  const found = listRows(store, kind, workbenchDate, ids);
  // 归档标记按种类、只读读到的这些单据的
  const archived = new Map<string, Set<number>>(
    flowKinds.map((k) => [k, store.archivedAmong(flowEntity(k), found.filter((r) => r.kind === k).map((r) => r.id))]),
  );
  const tasks = !kind || kind === 'task'
    ? taskFacts(store, ids && found.filter((r) => r.kind === 'task').map((r) => r.id))
    : { production: new Map<number, Production[]>(), waiting: new Map<number, number>(), started: new Set<number>() };
  return found
    .map((r) => ({ r, isArchived: !!archived.get(r.kind)?.has(r.id) }))
    .filter(({ isArchived }) => includeArchived || !isArchived)
    .flatMap(({ r, isArchived }) => {
      // view 里只有读内容（documentOf）会抛 StoredDataError，别的都按读出来的内容算
      const v = storedData.readListed(store.db, listedRecord(r), () =>
        view(r, tasks.production.get(r.id) || [], isArchived, tasks.started.has(r.id), tasks.waiting.get(r.id) || 0),
      );
      return v ? [v] : [];
    })
    .filter(ofKind(kind));
}
/** 列表里一张单据的内容在 core 的 storedData 里的种类 */
const LISTED = 'flow_documents.document';
/**
 * 列表、汇总里的一张单据：内容读不出来时出错记录写明是哪种单据、单号（storedData.readListed）。
 * 不写内部编号，出错记录的原因摘要里有
 */
export function listedRecord(r: Pick<z.output<typeof kindedRow>, 'id' | 'number' | 'kind' | 'document'>) {
  const name = flowDocNames[r.kind];
  return {
    kind: LISTED,
    id: String(r.id),
    content: r.document,
    problem: storedData.listedProblem(`${name} ${r.number} 的内容`),
  };
}
/**
 * 这几张单据里内容读得出来的编号：逐张按 storedContent 读（只读几项排列表、有一项看着坏了的，list-ids.ts）。
 * 在只给人看的列表里读不出来的略过、待记出错记录；不在列表里照常报错
 */
export function readableDocumentIds(store: Store, ids: readonly number[]) {
  const found = many(
    store.db, storedRow,
    'SELECT id,number,kind,status,document FROM flow_documents WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(ids),
  );
  return new Set(found.flatMap((r) => (storedData.readListed(store.db, listedRecord(r), () => storedContent(r.kind, r)) ? [r.id] : [])));
}
/** 列表里已经跳过（内容读不出来）、内容还是原样的单据编号：分页列表在 SQL 里排除它们，总数也不算（list-ids.ts） */
export function skippedDocumentIds(store: Store) {
  const idOf = (key: string) => Number(key.slice(LISTED.length + 1));
  return storedData.skippedKeys(store.db, [LISTED], (keys) =>
    many(
      store.db,
      storedRow,
      'SELECT id,number,kind,status,document FROM flow_documents WHERE id IN (SELECT value FROM json_each(?))',
      JSON.stringify(keys.map(idOf)),
    ).map(listedRecord),
  ).map(idOf);
}
/** 还没核对的单据编号（kind 不给就是全部种类）：给了种类的按 (kind,status) 索引找，不扫全部单据 */
export function draftIds(store: Store, kind?: FlowKind) {
  const idRow = rows.flow_documents.pick({ id: true });
  const found = kind
    ? many(store.db, idRow, "SELECT id FROM flow_documents WHERE kind=? AND status='draft'", kind)
    : many(store.db, idRow, "SELECT id FROM flow_documents WHERE status='draft'");
  return found.map((row) => row.id);
}
/** 视图按种类收窄：种类对不上按这张单据不存在报（kind 不给就不收窄） */
export function viewOfKind<K extends FlowKind>(v: FlowDocView, kind: K | undefined): FlowDocView<K> {
  if (!ofKind(kind)(v)) return fail('业务单据不存在。', 404);
  return v;
}
/** 读一张单据；给了 kind 就只认这一种 */
export function get<K extends FlowKind = FlowKind>(store: Store, id: number, kind?: K): FlowDocView<K> {
  const row = one(store.db, kindedRow, 'SELECT * FROM flow_documents WHERE id=?', id);
  if (!row) return fail('业务单据不存在。', 404);
  const task = row.kind === 'task';
  return viewOfKind(view(
    row,
    task ? confirmedProduction(store, [id]).get(id) || [] : [],
    store.archived(flowEntity(row.kind), id),
    task && !taskUntouched(store, id),
    task ? waitingGood(store, [id]).get(id) || 0 : 0,
  ), kind);
}
/** 生产任务还没开工：没有任何完工登记（待入库的也算开工了）。 */
export function taskUntouched(store: Store, taskId: number) {
  return !exists(
    store.db,
    "SELECT 1 FROM flow_refs r JOIN flow_documents d ON d.id=r.document_id WHERE r.task_id=? AND d.kind='production' AND d.status IN ('draft','confirmed') LIMIT 1",
    taskId,
  );
}
