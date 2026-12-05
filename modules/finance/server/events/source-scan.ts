import { rows } from '../../schema/rows.js';
/**
 * 财务对照业务来源：只读窗口给的来源（financeFacts.sources.heads，只有种类、编号、版本、状态、日期）和财务自己看到过的
 * （fin_source_observations）在程序里比，挑出这一版还没看过的、已经看不到的（单据、盘点流水被删了）。
 * 补扫（events.ts）、还没同步的计数和清单（events.ts、catch-up.ts）、月度台账和报表检查列的还没同步的单据（event-views.ts）都用它：
 * 一次窗口、一次观察记录，语句条数不随单据多少变；要读内容的再按批读原文（texts），逐条解析（readSource）。
 *
 * 平时只对照改过的：第一次（和答不上的时候）全量对照，记下结果、这条连接的改动游标（基础的 changeTrail）和要接着看的来源；
 * 以后只对照“要接着看的 ∪ 游标以后改过的”（来源和观察记录都挂着改动记号），语句条数、读的行数不随单据多少变。
 * 答不上就全量：没有记下的、别的连接写过库（data_version 变了）、这条连接没装上记号。结账检查、系统体检另外全量核对一次
 * （source-scan-check.ts）。
 */
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { many, one, registries, storedData } from '../../../core/server/index.js';
import { financeFacts } from '../../../finance-facts/server/index.js';
import type { SourceHead, SourceText } from '../base/finance-facts-types.js';
import { sourceHash, withNumber } from './source-fingerprint.js';
import type { FinanceSourceDocument } from './source-snapshot.js';
import { eventSourceKinds } from '../base/stored-values.js';
import { expectRow } from '../base/finance-rows.js';

/** 观察记录一条（对照要的几列），加上它挂的事件的状态和日期（被删的来源按它们判断要不要管、算在哪个月） */
const observation = rows.fin_source_observations
  .pick({ source_kind: true, source_id: true, source_version: true, status: true, event_id: true })
  .extend({ event_status: rows.fin_events.shape.status, event_date: rows.fin_events.shape.date });
type Observation = z.output<typeof observation>;
/** 这一版还没看过的来源：来源一条，加上财务上次看到它时挂的事件和那时的状态（第一次看到都是 null） */
export type UnseenSource = SourceHead & { previous: number | null; observed: string | null };

/** 一条来源：种类、编号 */
export type SourceRef = { kind: string; id: string };
/** 来源的“种类:编号”，和 core 的 storedData 跳过的键同一个写法 */
export const sourceKey = (s: SourceRef) => s.kind + ':' + s.id;
const observedKey = (o: Observation) => sourceKey({ kind: o.source_kind, id: o.source_id });
/** “种类:编号”拆回来（种类里没有冒号） */
export const refOf = (key: string): SourceRef => ({ kind: key.slice(0, key.indexOf(':')), id: key.slice(key.indexOf(':') + 1) });

/** 观察记录的改动记号：财务自己改观察记录（补扫、记已删除、初始化清空）记“种类:编号” */
const OBSERVATIONS = 'fin_source_observations';
registries.changeTrail.register('财务', {
  trails: [OBSERVATIONS],
  install(db) {
    db.exec(`
      CREATE TEMP TRIGGER trail_fin_source_observations_I AFTER INSERT ON main.fin_source_observations
      BEGIN SELECT change_trail('fin_source_observations',NEW.source_kind||':'||NEW.source_id); END;
      CREATE TEMP TRIGGER trail_fin_source_observations_U AFTER UPDATE ON main.fin_source_observations
      BEGIN
        SELECT change_trail('fin_source_observations',OLD.source_kind||':'||OLD.source_id);
        SELECT change_trail('fin_source_observations',NEW.source_kind||':'||NEW.source_id);
      END;
      CREATE TEMP TRIGGER trail_fin_source_observations_D AFTER DELETE ON main.fin_source_observations
      BEGIN SELECT change_trail('fin_source_observations',OLD.source_kind||':'||OLD.source_id); END;
    `);
  },
});

const observationColumns =
  'o.source_kind,o.source_id,o.source_version,o.status,o.event_id,e.status AS event_status,e.date AS event_date';
/** 财务看到过的来源（按“种类:编号”，按记下的先后）：全部，或只看 only 这几条 */
function observations(db: DatabaseSync, only?: readonly SourceRef[]) {
  const found = only
    ? many(
        db,
        observation,
        `SELECT ${observationColumns} FROM json_each(?) j
          CROSS JOIN fin_source_observations o ON o.source_kind=j.value->>'$.kind' AND o.source_id=j.value->>'$.id'
          JOIN fin_events e ON e.id=o.event_id ORDER BY o.rowid`,
        JSON.stringify(only),
      )
    : many(
        db,
        observation,
        `SELECT ${observationColumns} FROM fin_source_observations o JOIN fin_events e ON e.id=o.event_id ORDER BY o.rowid`,
      );
  return new Map(found.map((o) => [observedKey(o), o]));
}

/** 这些来源里这一版财务还没看过的：观察记录没有，或版本、状态和上次看到的不一样（先后同 heads） */
function unseenOf(heads: SourceHead[], seen: Map<string, Observation>): UnseenSource[] {
  return heads.flatMap((head) => {
    const o = seen.get(sourceKey(head));
    return o && o.source_version === head.version && o.status === head.status
      ? []
      : [{ ...head, previous: o?.event_id ?? null, observed: o?.status ?? null }];
  });
}

/**
 * 对照来源表头和观察记录：unseen、missing 见 scanSources；pending 是下次还要接着对照的（没对上的，
 * 和来源没了、没记成已删除、挂在启用前事件上的：事件状态变了就要算进 missing，事件不挂改动记号）。
 */
function compare(heads: SourceHead[], seen: Map<string, Observation>) {
  const present = new Set(heads.map(sourceKey));
  const gone = [...seen.values()].filter((o) => o.status !== 'deleted' && !present.has(observedKey(o)));
  const missing = gone
    .filter((o) => o.event_status !== 'before_opening')
    .map((o) => ({ kind: o.source_kind, id: o.source_id, eventId: o.event_id, date: o.event_date }));
  const unseen = unseenOf(heads, seen);
  const pending = [...unseen.map(sourceKey), ...gone.map(observedKey)];
  return { scan: { unseen, missing }, pending };
}
type Scan = ReturnType<typeof compare>['scan'];
/** 一次对照：结果、要接着对照的来源，和对照时这条连接的改动游标（没装上记号是 null） */
type Compared = ReturnType<typeof compare> & { cursor: number | null };

/** 全量对照：全部来源和全部观察记录 */
export function fullScan(db: DatabaseSync): Compared {
  const cursor = registries.changeTrail.cursor(db);
  return { cursor, ...compare(financeFacts.sources.heads(db), observations(db)) };
}

/**
 * 接着上一次对照：只对照上次要接着看的和游标以后改过的（来源、观察记录），表头和观察记录的先后和全量一样，结果也就和全量一样。
 * 这条连接没装上记号（答不上）是 null。
 */
function rescan(db: DatabaseSync, last: Compared): Compared | null {
  if (last.cursor === null) return null;
  const sources = financeFacts.sources.changes(db, last.cursor),
    observed = registries.changeTrail.since(db, OBSERVATIONS, last.cursor);
  if (!sources || !observed) return null;
  const cursor = registries.changeTrail.cursor(db);
  const keys = new Set([...last.pending, ...observed, ...sources.map(sourceKey)]);
  const refs = [...keys].map(refOf);
  return { cursor, ...compare(financeFacts.sources.heads(db, refs), observations(db, refs)) };
}

/** 库现在这一版的记号：本连接改过几行、别的连接提交过没有（任何一边写过都会变） */
const stampRow = z.object({ changes: z.number(), version: z.number() });
type Stamp = z.output<typeof stampRow>;
const stampOf = (db: DatabaseSync): Stamp =>
  expectRow(one(db, stampRow, 'SELECT total_changes() AS changes,data_version AS version FROM pragma_data_version'), '库的版本记号');
/** 上一次在事务外对照的结果（每个库一份）：库没变过就直接用，变了从它接着对照 */
const scans = new WeakMap<DatabaseSync, Compared & Stamp>();

/**
 * 对照全部来源：unseen 是这一版还没看过的（不分种类、状态：新确认的、内容变了的、已撤销或被更正替代的、盘点流水改写的；
 * 先后同 heads），missing 是看到过、来源已经没了、还没记成已删除的（启用前的不管），带着它挂的事件的编号和日期。
 * 库从上次对照以后没写过（本连接、别的连接都没有），就用上次的结果，一次请求里补扫判断和第一批、月度台账和报表检查的几处
 * 共用一次；本连接写过，从上次的结果接着对照改过的；别的连接写过、答不上的全量对照。交出去的不许改。
 * 只在事务外面存：事务回滚以后改动不在了，在事务里算的（看得到没提交的改动）存下来就会一直用它。事务里照样接着上次
 * 事务外的结果对照，不存、游标不往前走；回滚掉的改动记号还在，下次照样再对照一遍。
 */
export function scanSources(db: DatabaseSync): Scan {
  const stamp = stampOf(db);
  const known = scans.get(db);
  if (known && known.changes === stamp.changes && known.version === stamp.version) return known.scan;
  const fresh = (known && known.version === stamp.version ? rescan(db, known) : null) ?? fullScan(db);
  if (!db.isTransaction) scans.set(db, { ...fresh, ...stamp });
  return fresh.scan;
}

/** 丢掉记下的对照结果，下次全量对照（结账检查、系统体检核对出不一致时，source-scan-check.ts） */
export function forgetScan(db: DatabaseSync) {
  scans.delete(db);
}

/**
 * 来源现在的状态和补扫看到的不一样的（这一版还没补扫进来）：现在已撤销（含被更正替代）的、已被删的，
 * “种类:编号” → 现在的状态（reversed、deleted），JSON 文字。给 sourceIs 当参数。
 */
export function lapsedStatuses(db: DatabaseSync) {
  const { unseen, missing } = scanSources(db);
  const reversed = unseen.filter((s) => s.status === 'reversed' && s.observed === 'confirmed');
  return JSON.stringify(
    Object.fromEntries([...reversed.map((s) => [sourceKey(s), 'reversed']), ...missing.map((m) => [sourceKey(m), 'deleted'])]),
  );
}

/**
 * 财务事件（或别的带 source_kind、source_id 的行）e 的来源现在是不是 status（SQL 条件，带一个参数：lapsedStatuses 的结果）。
 * 财务看来源状态都走这一处：补扫看到的状态（财务自己的 fin_source_observations，被更正替代的原单也是已撤销），
 * 这一版还没补扫进来的撤销、删除按窗口现在的状态（补扫一次最多几批、坏单据被跳过时，写入照样拦得住撤销过的单据）。
 * 没有观察记录的（还没看到过）是 NULL，按不是算。
 */
export const sourceIs = (e: string, status: 'confirmed' | 'reversed') =>
  `coalesce(json_extract(?,'$."'||${e}.source_kind||':'||${e}.source_id||'"'),
    (SELECT seen.status FROM fin_source_observations seen WHERE seen.source_kind=${e}.source_kind AND seen.source_id=${e}.source_id))='${status}'`;

/**
 * 截至 end（含）还没同步进财务的来源有几条：这一版还没看过的（按单据日期；读不出来跳过的也算），
 * 加上被删、还没记成已删除的（按它挂的事件的日期）。
 */
export const unseenCount = ({ unseen, missing }: Scan, end: string) =>
  unseen.filter((s) => s.date <= end).length + missing.filter((m) => m.date <= end).length;

/** 一段日期里已确认的送货、到货单，这一版财务还没看过的（月度台账、报表检查按单据内容先算上；先后同 heads） */
export function unseenConfirmed(db: DatabaseSync, from: string, to: string) {
  return scanSources(db).unseen.filter(
    (s) => (s.kind === 'delivery' || s.kind === 'arrival') && s.status === 'confirmed' && s.date >= from && s.date <= to,
  );
}

/** 按批读这些来源的原文，按“种类:编号”对上 */
export function sourceTexts(db: DatabaseSync, refs: readonly SourceRef[]) {
  return new Map(financeFacts.sources.texts(db, refs).map((t) => [sourceKey(t), t]));
}

/** 已经跳过（内容读不出来）、内容还是原样的来源的“种类:编号”：补扫不再读它们（core 的 storedData） */
export function skippedSources(db: DatabaseSync) {
  return new Set(
    storedData.skippedKeys(db, eventSourceKinds, (keys) =>
      financeFacts.sources.texts(db, keys.map(refOf)).map((t) => ({ kind: t.kind, id: t.id, content: t.text })),
    ),
  );
}

/** 补扫跳过的单据、采购退货在出错记录里的说法（number 是单号，没有写编号）：它一直算没同步，结账前要修好 */
export const unsyncedProblem = (number: string) =>
  `单据 ${number} 的内容读不出来，没有同步进财务；在库里改好后下次打开财务自动补上，结账前要修好。`;

/**
 * 读一条来源：快照存的财务口径（窗口解析出来的，加上单号）和来源指纹（按算进指纹的内容算，见 sourceHash）。
 * 内容读不出来抛 StoredDataError。
 */
export function readSource(source: SourceText): { doc: FinanceSourceDocument; hash: string } {
  const { doc, counted } = financeFacts.sources.read(source);
  return { doc: withNumber(doc, source.number), hash: sourceHash(source, counted) };
}

/**
 * 同 readSource，内容读不出来的记下跳过、返回 null（core 的 storedData.readOrSkip）：补扫和列“还没同步的单据”的地方
 * （月度台账、报表检查）都用它，一张坏单据不让整批、整页出错。它照样算“还没同步”（unseenSources）。
 */
export function readSourceOrSkip(db: DatabaseSync, source: SourceText) {
  const record = { kind: source.kind, id: source.id, content: source.text, problem: unsyncedProblem(source.number ?? source.id) };
  return storedData.readOrSkip(db, record, () => readSource(source));
}
