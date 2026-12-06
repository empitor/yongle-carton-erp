import { rows } from '../../schema/rows.js';
import { z } from 'zod';
import type { Store } from '../../../core/server/index.js';
import { StoredDataError, many, storedData } from '../../../core/server/index.js';
import { FINISHED_UNIT, quantityString } from '../../../core/shared/index.js';
import { movementSource } from '../../../operations/shared/index.js';
import { operationsReads, stockLedger, operationsForFlow } from '../../../operations/server/index.js';
import { flowDocNames, flowKinds, flowStatus, flowStatusText, purchaseReturnStatuses } from '../../shared/index.js';
import { signed } from './correction-movements.js';
import { currentReceivedUnits } from './receipt-events.js';
import { storedContent } from '../documents/read.js';
import { readReturnDocument } from '../documents/return-document.js';
import { taskProgressMismatches, type TaskProgress } from '../documents/task-progress.js';

/*
 * 库存全库一致性核对（系统体检 system.check 用）：只读只报，不修数据。七项：
 * 已撤销、已更正的单据和已撤销的采购退货名下流水冲平；待核对、已取消的单据没有流水；已生效的单据名下没有冲回流水；
 * 单据和采购退货的流水都挂在还在的单据上（删单据时流水改成系统维护、不再挂编号）；
 * 每个库存品的流水逐笔重算前后结余对得上；采购明细的已到货缓存和按到货单现算的一致；
 * 生产任务的完工进度缓存（计划数、已入库合格数）和按单据现算的一致。
 * 这里只核对数量；和账面价值的对比在财务（costing-book-check.ts），体检把两边合起来报。每项交出全部说法，
 * 只列前几条、另给总数由体检统一做（assistant 的 system.ts）；报的话不带内部编号。
 * 已到货要解析到货单、采购退货和采购明细的内容：有读不出来的，这一项记成“没做完”并写明是哪份，别的几项照常核对；
 * 完工进度要读生产任务、完工单的数量，读不出来的同样记成“没做完”。
 * 另交出内容读不出来的单据和采购退货（unreadableDocuments）：列表、汇总里略过的那些，体检另列，不算库存核对。
 */

/** 单据流水的来源种类：撤销、更正冲回的流水记在原单编号下（来源 flow_reversal），和原单的流水合起来应为 0 */
const documentSources = [movementSource.arrival, movementSource.production, movementSource.delivery, movementSource.reversal];
const idRow = rows.flow_documents.pick({ id: true });
const documentRow = rows.flow_documents
  .pick({ id: true, number: true, status: true, replaced_by: true, delivered_at: true })
  .extend({ kind: z.enum(flowKinds) });
const returnRow = rows.purchase_returns.pick({ id: true, number: true });
const returnIdRow = rows.purchase_returns.pick({ id: true });
const contentRow = rows.flow_documents.pick({ id: true, number: true, document: true });
const returnContentRow = rows.purchase_returns.pick({ id: true, number: true, document: true });
const REVERSED_RETURN: (typeof purchaseReturnStatuses)[number] = 'reversed';
type SourceTotal = ReturnType<typeof operationsForFlow.sourceMovementTotals>[number];
type OrphanTotal = ReturnType<typeof operationsForFlow.orphanMovementTotals>[number];

/**
 * 这几种状态的单据编号，写成流水 source_id 那样的文字。
 * 带上全部种类是为了走 (kind,status) 的覆盖索引，只读这几种状态的，不整表扫单据。
 */
function documentIds(store: Store, statuses: readonly string[]) {
  return many(
    store.db, idRow,
    'SELECT id FROM flow_documents WHERE kind IN (SELECT value FROM json_each(?)) AND status IN (SELECT value FROM json_each(?))',
    JSON.stringify(flowKinds), JSON.stringify(statuses),
  ).map((d) => String(d.id));
}

/** 按编号查单据：种类、单号、状态，和给人看的叫法（如“到货单 DH-…（已撤销）”），键是流水 source_id 那样的文字 */
function documentsById(store: Store, ids: readonly string[]) {
  const found = many(
    store.db, documentRow,
    'SELECT id,kind,number,status,replaced_by,delivered_at FROM flow_documents WHERE id IN (SELECT value FROM json_each(?))',
    JSON.stringify(ids.map(Number)),
  );
  const status = (d: (typeof found)[number]) => flowStatusText({ ...d, replacedBy: d.replaced_by, deliveredAt: d.delivered_at });
  return new Map(
    found.map((d) => [String(d.id), { status: d.status, name: flowDocNames[d.kind] + ' ' + d.number + '（' + status(d) + '）' }]),
  );
}

type Named = Map<string, { name: string }>;
/** 流水合计里出现的那几张单据（按编号查） */
const documentsOf = (store: Store, totals: readonly SourceTotal[]) =>
  documentsById(store, [...new Set(totals.map((r) => r.sourceId))]);

/** 已撤销、已更正的单据和已撤销的采购退货：名下每个库存品的流水净额不是 0 的 */
function unbalancedReversals(store: Store) {
  const left = (totals: SourceTotal[], named: Named) =>
    totals.map((r) => named.get(r.sourceId)?.name + '名下的流水合计应为 0，现在' + r.name + ' ' + signed(r.units) + ' ' + r.unit);
  const docs = operationsForFlow
    .sourceMovementTotals(store.db, { kinds: documentSources, ids: documentIds(store, [flowStatus.reversed]) })
    .filter((r) => r.units !== 0);
  const returns = new Map(
    many(store.db, returnRow, 'SELECT id,number FROM purchase_returns WHERE status=? ORDER BY id', REVERSED_RETURN)
      .map((r) => [String(r.id), { name: '采购退货 ' + r.number + '（已撤销）' }]),
  );
  const returnTotals = operationsForFlow
    .sourceMovementTotals(store.db, { kinds: [movementSource.purchaseReturn], ids: [...returns.keys()] })
    .filter((r) => r.units !== 0);
  return [...left(docs, documentsOf(store, docs)), ...left(returnTotals, returns)];
}

/**
 * 单据名下记了不该有的流水：totals 是那几张单据名下的流水合计，docs 是已按编号查好的这几张单据。
 * 按单据报笔数和库存品，what 是说法
 */
function unexpectedMovements(totals: readonly SourceTotal[], docs: Named, what: string) {
  const byDoc = new Map<string, { count: number; names: string[] }>();
  for (const r of totals) {
    const d = byDoc.get(r.sourceId) ?? { count: 0, names: [] };
    byDoc.set(r.sourceId, { count: d.count + r.count, names: [...d.names, r.name] });
  }
  return [...byDoc].map(([id, d]) => docs.get(id)?.name + what + '，现在记了 ' + d.count + ' 笔（' + d.names.join('、') + '）');
}

/** 待核对、已取消的单据记了流水 */
function pendingWithMovements(store: Store) {
  const ids = documentIds(store, [flowStatus.draft, flowStatus.cancelled]);
  const totals = operationsForFlow.sourceMovementTotals(store.db, { kinds: documentSources, ids });
  return unexpectedMovements(totals, documentsOf(store, totals), '不该有流水');
}

/**
 * 已生效的单据名下记了冲回流水。几乎全部单据都已生效、冲回流水只有几笔：
 * 先合计全部冲回流水，再按这几张的编号查状态，只留已生效的（挂在已不存在的单据上的归 orphanMovements）。
 */
function effectiveWithReversals(store: Store) {
  const totals = operationsForFlow.kindMovementTotals(store.db, [movementSource.reversal]);
  const docs = documentsOf(store, totals);
  const effective = totals.filter((r) => docs.get(r.sourceId)?.status === flowStatus.confirmed);
  return unexpectedMovements(effective, docs, '名下不该有冲回流水');
}

/** 单据、采购退货来源的流水挂在已不存在的单据上（或没挂编号）：按库存品报笔数和净额 */
function orphanMovements(store: Store) {
  const docIds = many(store.db, idRow, 'SELECT id FROM flow_documents').map((d) => String(d.id));
  const returnIds = many(store.db, returnIdRow, 'SELECT id FROM purchase_returns').map((r) => String(r.id));
  const said = (where: string) => (r: OrphanTotal) =>
    r.name + '有 ' + r.count + ' 笔流水挂在已不存在的' + where + '上（合计 ' + signed(r.units) + ' ' + r.unit + '）';
  return [
    ...operationsForFlow.orphanMovementTotals(store.db, { kinds: documentSources, ids: docIds }).map(said('单据')),
    ...operationsForFlow.orphanMovementTotals(store.db, { kinds: [movementSource.purchaseReturn], ids: returnIds }).map(said('采购退货')),
  ];
}

/** 流水逐笔重算前后结余对不上的库存品 */
function ledgerMismatches(store: Store) {
  const text = (units: number, unit: string) => quantityString(units) + ' ' + unit;
  return operationsForFlow.ledgerMismatches(store.db).map(
    (r) => r.name + '有 ' + r.wrong + ' 笔流水的前后结余和逐笔重算对不上（按流水合计 ' + text(r.units, r.unit) +
      '，最后一笔记的结余 ' + text(r.recorded, r.unit) + '）',
  );
}

/** 采购明细的已到货缓存和按到货单现算的不一致 */
function receivedMismatches(store: Store) {
  const current = currentReceivedUnits(store);
  const wrong = operationsForFlow.purchaseLineReceived(store.db).filter((l) => l.received_units !== (current.get(l.id) || 0));
  const lines = operationsReads.purchaseLines(store.db, wrong.map((l) => l.id));
  const said = (units: number, unit: string) => quantityString(units) + (unit && ' ' + unit);
  return wrong.map((l) => {
    const line = lines.get(l.id),
      unit = line?.item.unit ?? '';
    // 采购明细有外键挂着采购单，正常都查得到；查不到也照样报，不让这一处从总数里消失
    return (line ? '采购单 ' + line.purchaseNumber + ' 的' + line.item.name : '有一条读不到采购单的采购明细') +
      '已到货记 ' + said(l.received_units, unit) + '，按到货单算 ' + said(current.get(l.id) || 0, unit);
  });
}

const unfinished = (what: string) => '库存一致性核对没做完：' + what + '的内容读不出来，采购已到货没有核对';
/**
 * 已到货核对读库出错时，逐份找出读不出来的内容：到货单、采购退货写明单号，采购明细报几条（读不出来就没有名称可报）。
 * 单据和退货行上的列不用找：表是 STRICT 的，行结构（schema/rows.ts）按建表生成，读不坏。
 */
function unreadableSources(store: Store) {
  const arrivals = many(store.db, contentRow, "SELECT id,number,document FROM flow_documents WHERE kind='arrival' ORDER BY id")
    .filter((row) => storedData.unreadable(() => storedContent('arrival', row)))
    .map((row) => unfinished(flowDocNames.arrival + ' ' + row.number + ' '));
  const returns = many(store.db, returnContentRow, 'SELECT id,number,document FROM purchase_returns ORDER BY id')
    .filter((row) => storedData.unreadable(() => readReturnDocument(row)))
    .map((row) => unfinished('采购退货 ' + row.number + ' '));
  const lineIds = operationsForFlow.purchaseLineReceived(store.db).map((l) => l.id);
  const lines = operationsForFlow.purchaseLineDocuments(store.db, lineIds)
    .filter((l) => storedData.unreadable(() => stockLedger.readPurchaseLineDocument(l.document, l.id))).length;
  return [...arrivals, ...returns, ...(lines ? [unfinished('有 ' + lines + ' 条采购明细')] : [])];
}

/** 全库逐张核对内容时一批读多少张（不一次把全部单据的内容读进来） */
const SCAN_BATCH = 500;
const kindContentRow = contentRow.extend({ kind: z.enum(flowKinds) });
/**
 * 内容读不出来的单据、采购退货：单据页、今日、经营概况这些列表和汇总里略过的（core 的 storedData），财务也同步不了。
 * 逐张按读单据的同一份结构现读：改好了就不再报，重启后照样查得出来。报种类和单号，不带内部编号。
 */
function unreadableDocuments(store: Store) {
  const found: string[] = [];
  for (let after = 0; ; ) {
    const batch = many(
      store.db, kindContentRow,
      'SELECT id,kind,number,document FROM flow_documents WHERE id>? ORDER BY id LIMIT ?', after, SCAN_BATCH,
    );
    if (!batch.length) break;
    for (const row of batch)
      if (storedData.unreadable(() => storedContent(row.kind, row)))
        found.push(flowDocNames[row.kind] + ' ' + row.number + ' 的内容');
    after = batch[batch.length - 1].id;
  }
  const returns = many(store.db, returnContentRow, 'SELECT id,number,document FROM purchase_returns ORDER BY id')
    .filter((row) => storedData.unreadable(() => readReturnDocument(row)))
    .map((row) => '采购退货 ' + row.number + ' 的内容');
  return [...found, ...returns];
}

/** 已到货核对：到货单、采购明细或退货内容读不出来时，不报对不上，记成“没做完”并写明是哪份 */
function receivedCheck(store: Store) {
  try {
    return { mismatches: receivedMismatches(store), unfinished: [] };
  } catch (e) {
    if (!(e instanceof StoredDataError)) throw e;
    const found = unreadableSources(store);
    // 三种内容都读得出来，出错的就不是它们：照原样报错，不笼统记“没做完”
    if (!found.length) throw e;
    return { mismatches: [], unfinished: found };
  }
}

/** 生产任务的完工进度缓存和按单据现算的不一致（task-progress.ts）；生产任务、完工单的数量读不出来时记成没做完 */
function taskProgressCheck(store: Store) {
  const said = (p: TaskProgress | null) =>
    p ? '计划 ' + quantityString(p.planned) + ' ' + FINISHED_UNIT + '、已入库 ' + quantityString(p.completed) + ' ' + FINISHED_UNIT : '没有';
  try {
    const mismatches = taskProgressMismatches(store).map(
      (m) => (m.number ? '生产任务 ' + m.number : '一张已经不在的生产任务') + '的完工进度记' + said(m.cached) + '，按单据算' + said(m.current),
    );
    return { mismatches, unfinished: [] };
  } catch (e) {
    if (!(e instanceof StoredDataError)) throw e;
    return { mismatches: [], unfinished: ['库存一致性核对没做完：有生产任务或完工单的数量读不出来，生产任务的完工进度没有核对'] };
  }
}

/**
 * 库存全库一致性核对：七项各交出全部说法；unfinished 是没核对完的（哪份内容读不出来）；
 * unreadableDocuments 是内容读不出来的单据、采购退货（体检另列）
 */
export function inventoryConsistency(store: Store) {
  const received = receivedCheck(store),
    progress = taskProgressCheck(store);
  return {
    reversedNotZero: unbalancedReversals(store),
    pendingWithMovements: pendingWithMovements(store),
    effectiveWithReversals: effectiveWithReversals(store),
    orphanMovements: orphanMovements(store),
    ledgerMismatches: ledgerMismatches(store),
    receivedMismatches: received.mismatches,
    taskProgressMismatches: progress.mismatches,
    unfinished: [...received.unfinished, ...progress.unfinished],
    unreadableDocuments: unreadableDocuments(store),
  };
}
