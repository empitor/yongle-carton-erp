/**
 * 补扫对照的自检（结账检查、系统体检用）：全量对照一次，和平时只对照改过的结果（source-scan.ts 的 scanSources）逐条比。
 * 对不上说明有改动没记上改动记号：丢掉记下的结果（这以后先全量对照一次，结账检查接下来各步用的就是全量的），
 * 记一行运行日志，交出对不上的来源给人看的说法（单号；单据已删的用财务记下的单号，都没有的写种类叫法和“单号未记”）。
 * 另给体检找内容读不出来、没同步进财务的来源（unreadableSources）。
 */
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { many, storedData } from '../../../core/server/index.js';
import { rows } from '../../schema/rows.js';
import type { SourceText } from '../base/finance-facts-types.js';
import { unreadableReturns } from './return-estimates.js';
import { forgetScan, fullScan, readSource, refOf, scanSources, sourceKey, sourceTexts, type SourceRef } from './source-scan.js';

type Scan = ReturnType<typeof scanSources>;

/** 一次对照的结果按来源摊开：“种类:编号” → 它在结果里的样子 */
function flatten({ unseen, missing }: Scan) {
  const out = new Map<string, string>();
  const add = (s: SourceRef, value: unknown) => out.set(sourceKey(s), (out.get(sourceKey(s)) ?? '') + JSON.stringify(value));
  for (const s of unseen) add(s, { unseen: s });
  for (const m of missing) add(m, { missing: m });
  return out;
}

/** 来源种类给人看的叫法（种类见 modules/finance-facts/server/source-kinds.ts），报读不出来、对不上又没单号的来源时用 */
const sourceNames: Record<string, string> = { delivery: '送货单', arrival: '到货单', production: '完工单', stock: '盘点调整' };

const recordedNumber = z.object({ kind: z.string(), id: z.string(), number: rows.fin_events.shape.source_number });
/** 来源给人看的说法：现在的单号（盘点流水是拼的说明）；没有的用财务事件记下的单号；都没有写“送货单（单号未记）” */
function describe(db: DatabaseSync, refs: readonly SourceRef[]) {
  const texts = sourceTexts(db, refs);
  const recorded = new Map(
    many(
      db,
      recordedNumber,
      `SELECT o.source_kind AS kind,o.source_id AS id,e.source_number AS number FROM json_each(?) j
        CROSS JOIN fin_source_observations o ON o.source_kind=j.value->>'$.kind' AND o.source_id=j.value->>'$.id'
        JOIN fin_events e ON e.id=o.event_id`,
      JSON.stringify(refs),
    ).map((r) => [sourceKey(r), r.number]),
  );
  const unnumbered = (r: SourceRef) => (sourceNames[r.kind] ?? '单据') + '（单号未记）';
  return refs.map((r) => texts.get(sourceKey(r))?.number ?? recorded.get(sourceKey(r)) ?? unnumbered(r));
}

/**
 * 内容读不出来、没有同步进财务的来源（补扫逐张跳过的）：这一版还没看过的来源逐张按补扫的同一份读法（readSource）现读，
 * 加上要冲减暂估、内容读不出来的采购退货。改好了就不再报，重启后照样查得出来。报种类和单号，不带内部编号。只读。
 */
export function unreadableSources(db: DatabaseSync): string[] {
  const { unseen } = scanSources(db),
    texts = unseen.length ? sourceTexts(db, unseen) : new Map<string, SourceText>();
  const sources = unseen.flatMap((s) => {
    const text = texts.get(sourceKey(s));
    if (!text || !storedData.unreadable(() => readSource(text))) return [];
    return [(sourceNames[s.kind] ?? '单据') + ' ' + (text.number ?? s.id) + ' 的内容'];
  });
  return [...sources, ...unreadableReturns(db).map((number) => '采购退货 ' + number + ' 的内容')];
}

/** 只对照改过的和全量对照不一样的来源（说法见 describe）；一样是空的 */
export function sourceScanCheck(db: DatabaseSync): string[] {
  const quick = flatten(scanSources(db)),
    full = flatten(fullScan(db).scan);
  const differ = [...new Set([...quick.keys(), ...full.keys()])].filter((key) => quick.get(key) !== full.get(key));
  if (!differ.length) return [];
  forgetScan(db);
  const described = describe(db, differ.map(refOf));
  // 日志给维护人员看，带上种类和编号（单号未记的也找得到是哪张）
  console.error('[财务补扫] 只对照改过的来源和全量对照对不上，已改回全量对照：' + described.join('、') + '（' + differ.join('、') + '）');
  return described;
}
