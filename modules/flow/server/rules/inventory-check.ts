import { rows } from '../../schema/rows.js';
import { z } from 'zod';
import type { Store } from '../../../core/server/index.js';
import { StoredDataError, many } from '../../../core/server/index.js';
import { quantityString } from '../../../core/shared/index.js';
import { movementSource } from '../../../operations/shared/index.js';
import { operationsReads } from '../../../operations/server/index.js';
import { flowDocNames, flowKinds, flowStatus, flowStatusText, purchaseReturnStatuses } from '../../shared/index.js';
import { signed } from './correction-movements.js';
import { currentReceivedUnits } from './receipt-events.js';
import { storedContent } from '../documents/read.js';

/*
 * 库存全库一致性核对（系统体检 system.check 用）：只读只报，不修数据。四项：
 * 已撤销、已更正的单据和已撤销的采购退货名下流水冲平；待核对、已取消的单据没有流水；
 * 每个库存品的流水逐笔重算前后结余对得上；采购明细的已到货缓存和按到货单现算的一致。
 * 账面价值在财务里，体检不比，库存只核对数量。每项只列前 shown 条，另给总数；报的话不带内部编号。
 * 已到货要解析到货单内容：有读不出来的，这一项记成“没做完”并写明是哪张单据，别的几项照常核对。
 */

/** 单据流水的来源种类：撤销、更正冲回的流水记在原单编号下（来源 flow_reversal），和原单的流水合起来应为 0 */
const documentSources = [movementSource.arrival, movementSource.production, movementSource.delivery, movementSource.reversal];
const documentRow = rows.flow_documents.pick({ id: true, number: true, status: true, replaced_by: true }).extend({ kind: z.enum(flowKinds) });
const returnRow = rows.purchase_returns.pick({ id: true, number: true });
const contentRow = rows.flow_documents.pick({ id: true, number: true, document: true });
const REVERSED_RETURN: (typeof purchaseReturnStatuses)[number] = 'reversed';

/** 一项核对的结果：总共几处，前几处的说法 */
type Finding = { total: number; items: string[] };
const finding = (items: string[], shown: number): Finding => ({ total: items.length, items: items.slice(0, shown) });

function documentsIn(store: Store, statuses: readonly string[]) {
  const found = many(
    store.db, documentRow,
    'SELECT id,kind,number,status,replaced_by FROM flow_documents WHERE status IN (SELECT value FROM json_each(?)) ORDER BY id',
    JSON.stringify(statuses),
  );
  return new Map(found.map((d) => [String(d.id), flowDocNames[d.kind] + ' ' + d.number + '（' + flowStatusText({ ...d, replacedBy: d.replaced_by }) + '）']));
}

/** 已撤销、已更正的单据和已撤销的采购退货：名下每个库存品的流水净额不是 0 的 */
function unbalancedReversals(store: Store) {
  const docs = documentsIn(store, [flowStatus.reversed]);
  const returns = new Map(
    many(store.db, returnRow, 'SELECT id,number FROM purchase_returns WHERE status=? ORDER BY id', REVERSED_RETURN)
      .map((r) => [String(r.id), '采购退货 ' + r.number + '（已撤销）']),
  );
  const left = (names: Map<string, string>, kinds: readonly string[]) =>
    operationsReads.sourceMovementTotals(store.db, { kinds, ids: [...names.keys()] }).filter((r) => r.units !== 0).map(
      (r) => names.get(r.sourceId) + '名下的流水合计应为 0，现在' + r.name + ' ' + signed(r.units) + ' ' + r.unit,
    );
  return [...left(docs, documentSources), ...left(returns, [movementSource.purchaseReturn])];
}

/** 待核对（待入库、待送货）、已取消的单据不该有流水 */
function pendingWithMovements(store: Store) {
  const docs = documentsIn(store, [flowStatus.draft, flowStatus.cancelled]);
  const byDoc = new Map<string, { count: number; names: string[] }>();
  for (const r of operationsReads.sourceMovementTotals(store.db, { kinds: documentSources, ids: [...docs.keys()] })) {
    const d = byDoc.get(r.sourceId) ?? { count: 0, names: [] };
    byDoc.set(r.sourceId, { count: d.count + r.count, names: [...d.names, r.name] });
  }
  return [...byDoc].map(([id, d]) => docs.get(id) + '不该有流水，现在记了 ' + d.count + ' 笔（' + d.names.join('、') + '）');
}

/** 流水逐笔重算前后结余对不上的库存品 */
function ledgerMismatches(store: Store) {
  const text = (units: number, unit: string) => quantityString(units) + ' ' + unit;
  return operationsReads.ledgerMismatches(store.db).map(
    (r) => r.name + '有 ' + r.wrong + ' 笔流水的前后结余和逐笔重算对不上（按流水合计 ' + text(r.units, r.unit) +
      '，最后一笔记的结余 ' + text(r.recorded, r.unit) + '）',
  );
}

/** 采购明细的已到货缓存和按到货单现算的不一致 */
function receivedMismatches(store: Store) {
  const current = currentReceivedUnits(store);
  const wrong = operationsReads.purchaseLineReceived(store.db).filter((l) => l.received_units !== (current.get(l.id) || 0));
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
/** 读不出内容的到货单（只在已到货核对读库出错时逐张找一遍，说清是哪张） */
function unreadableArrivals(store: Store) {
  return many(store.db, contentRow, "SELECT id,number,document FROM flow_documents WHERE kind='arrival' ORDER BY id").flatMap((row) => {
    try {
      storedContent('arrival', row);
      return [];
    } catch (e) {
      if (e instanceof StoredDataError) return [unfinished(flowDocNames.arrival + ' ' + row.number + ' ')];
      throw e;
    }
  });
}

/** 已到货核对：到货单、采购明细或退货内容读不出来时，不报对不上，记成“没做完” */
function receivedCheck(store: Store) {
  try {
    return { mismatches: receivedMismatches(store), unfinished: [] };
  } catch (e) {
    if (!(e instanceof StoredDataError)) throw e;
    const arrivals = unreadableArrivals(store);
    return { mismatches: [], unfinished: arrivals.length ? arrivals : [unfinished('有采购明细或采购退货')] };
  }
}

/** 库存全库一致性核对：四项各给总数和前 shown 条说法；unfinished 是没核对完的（哪张单据读不出来） */
export function inventoryConsistency(store: Store, shown: number) {
  const received = receivedCheck(store);
  return {
    reversedNotZero: finding(unbalancedReversals(store), shown),
    pendingWithMovements: finding(pendingWithMovements(store), shown),
    ledgerMismatches: finding(ledgerMismatches(store), shown),
    receivedMismatches: finding(received.mismatches, shown),
    unfinished: finding(received.unfinished, shown),
  };
}
