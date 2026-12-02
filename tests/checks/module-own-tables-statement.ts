// 带着调用点把能还原的 SQL 文字还原成整句再扫（外层 WITH 起的名字、拼进来的文字一起算），不分段扫。
// 证明不了就报：能还原成文字的拼接（module-own-tables-fragments.ts 说得清的）按还原出来的整句判；还原不出来的，拼在表名位置
// 记“表名拼出来”，交给读写库函数的整句里拼在别处的记“SQL 不是本文件写的”。名字有一截是拼的、拼进来的会写库，都判不了。
import ts from 'typescript';
import { finalModuleOf } from './module-map.js';
import {
  expandAt,
  headsAt,
  join,
  literal,
  MAX_VARIANTS,
  referenceStaysInModule,
  spliced,
  type Piece,
} from './module-own-tables-fragments.js';
import { ownSqlFacts, type DynamicHit, type OwnSqlFacts } from './module-own-tables-scan.js';
import { provedUserVersion } from './module-own-tables-pragma.js';
import type { Facts, FileLoader } from './module-sql.js';
import { spliceImportTarget, traceExportOrigin } from './module-sql-bindings.js';
import type { SqlString } from './module-sql-text.js';

export type Site = { file: string; facts: Facts; loader: FileLoader };

/** 从本模块别的文件导入的（片段函数的调用、先接到本地常量上的也算） */
function isImportedFragment(site: Site, expr: ts.Expression): boolean {
  const imported = spliceImportTarget(site.facts.source, expr);
  const target = imported && site.loader.resolveImport(site.file, imported.spec);
  const origin = imported && target ? traceExportOrigin(target, imported.exported, site.loader) : undefined;
  return !!origin && origin.file !== site.file && finalModuleOf(origin.file)?.name === finalModuleOf(site.file)?.name;
}

/** 一种整句；regions[i] 是第 i 处拼接在里面的起止，holes 是留了占位的那几处，repeatedSlots 是为检查接缝复制两份的 map().join() 槽位 */
type Variant = { piece: Piece; regions: [number, number][]; holes: number[]; repeatedSlots: number[] };

/** 每处拼接用哪几种文字：要判的先占组合数，别的放得下才展开；占不下、还原不出来的是 undefined */
function chooseOptions(expanded: (Piece[] | undefined)[], judged: ReadonlySet<number>): (Piece[] | undefined)[] {
  let size = 1;
  const chosen = expanded.map((): Piece[] | undefined => undefined);
  const order = [...judged, ...expanded.keys()].filter((slot, i, all) => all.indexOf(slot) === i);
  for (const slot of order) {
    const option = expanded[slot];
    if (!option?.length || size * option.length > MAX_VARIANTS) continue;
    size *= option.length;
    chosen[slot] = option;
  }
  return chosen;
}

/** 外层这段按每处拼接选中的文字拼出所有整句；没选中文字的那处留占位 */
function reconstruct(str: SqlString, options: (Piece[] | undefined)[]): Variant[] {
  const literals = str.text.split('\u0001');
  let variants: Variant[] = [{ piece: literal(literals[0]), regions: [], holes: [], repeatedSlots: [] }];
  options.forEach((option, i) => {
    variants = variants.flatMap((v) =>
      (option ?? [literal('\u0001')]).map((part): Variant => ({
        piece: join(join(v.piece, option ? spliced(part) : part), literal(literals[i + 1])),
        regions: [...v.regions, [v.piece.text.length, v.piece.text.length + part.text.length]],
        holes: option ? v.holes : [...v.holes, i],
        repeatedSlots: part.repeated ? [...v.repeatedSlots, i] : v.repeatedSlots,
      })),
    );
  });
  return variants;
}

/** 扫一段 SQL 文字：名字后面紧挨着的拼接，按它拼进来的开头隔不隔得开认是不是半截名字 */
export const scanString = (site: Site, str: SqlString) =>
  ownSqlFacts([str], (node) => headsAt(site.file, site.facts, site.loader, node));

const scanVariant = (site: Site, str: SqlString, v: Variant) =>
  scanString(site, {
    text: v.piece.text,
    line: str.line,
    lines: [],
    splices: v.holes.map((i) => str.splices[i]),
    spliceNodes: v.holes.map((i) => str.spliceNodes[i]),
    node: str.node,
  });

/** 单独扫一处拼进来的文字（不带外层）读写建了什么 */
const scanAlone = (text: string, node: ts.Expression) =>
  ownSqlFacts([{ text, line: 0, lines: [], splices: [], spliceNodes: [], node }]);

/** 这个名字有一截是拼进来的：拼接处落在名字中间（紧挨着还原不出来的占位的，扫的时候就记成拼出来的表名了） */
const glued = (piece: Piece, { table, at }: { table: string; at: number }) =>
  piece.cuts.some((cut) => cut > at && cut < at + table.length);

const overlaps = ([start, end]: [number, number], at: number, length: number) => at < end && at + length > start;
const hitLength = (d: DynamicHit) => d.at - d.start + 1;

/** 一处表名位置在这种整句里占的那一截：拼接处，连着紧挨在它前面写死的半截名字 */
const spanOf = (v: Variant, slot: number, hit: DynamicHit): [number, number] => [
  v.regions[slot][0] - (hit.at - hit.start),
  v.regions[slot][1],
];

/** 这一截读到的表；会写库、是空的、名字有一截是拼的、碰到还原不出来的拼接，是 undefined */
function spanReads(v: Variant, found: OwnSqlFacts, span: [number, number]): string[] | undefined {
  const touched = (items: readonly { table: string; at: number }[]) => items.some((w) => overlaps(span, w.at, w.table.length));
  const dynamic = [...found.dynamicReads, ...found.inSplices, ...found.dynamicMutations];
  if (touched(found.writes) || touched(found.creates) || dynamic.some((d) => overlaps(span, d.start, hitLength(d)))) return undefined;
  const reads = found.reads.filter((r) => overlaps(span, r.at, r.table.length));
  if (!v.piece.text.slice(...span).trim() || reads.some((r) => glued(v.piece, r))) return undefined;
  return reads.map((r) => r.table);
}

/** 判出来的一条：读、写、建了哪张表，表名拼出来（spliced），整句里拼进了证明不了的（foreign） */
export type Finding =
  | { line: number; kind: 'read' | 'write' | 'create'; table: string }
  | { line: number; kind: 'spliced'; splice: string }
  | { line: number; kind: 'foreign'; sql: string };

type Named = { table: string; at: number };

/** known 里有同名的就抵掉一个（直接扫外层那段时已经算过的） */
function minus(items: readonly Named[], known: readonly { table: string }[]): Named[] {
  const left = known.map((k) => k.table);
  return items.filter(({ table }) => {
    const i = left.indexOf(table);
    if (i >= 0) left.splice(i, 1);
    return i < 0;
  });
}

/** 别处已经算过的读写建 */
type Known = Pick<OwnSqlFacts, 'reads' | 'writes' | 'creates'>;

/**
 * 不在要判的那几截里、又不是别处已经算过的读写建：拼进来的文字和外层接起来才有的，嵌在拼接里的模板带进来的，片段函数按这次的实参拼出来的。
 * known：直接扫外层那段得到的，加上引用常量的那几处单独扫出来的（常量的文字在它定义的地方整句判过）。
 * slotLine：第几处拼接在源码的哪一行；落在写死的文字里的记外层这段开头那行。
 */
function surfaced(str: SqlString, v: Variant, scanned: { found: OwnSqlFacts; known: Known }, spans: [number, number][], slotLine: (slot: number) => number): Finding[] {
  const { found, known } = scanned;
  const slotAt = ({ table, at }: Named) => v.regions.findIndex((region) => overlaps(region, at, table.length));
  const lineAt = (n: Named) => (slotAt(n) < 0 ? str.line : slotLine(slotAt(n)));
  const outside = (items: readonly Named[]) => items.filter(({ table, at }) => spans.every((span) => !overlaps(span, at, table.length)));
  const reads = outside(found.reads);
  const repeated = new Set(v.repeatedSlots);
  const seenRepeated = new Set<string>();
  const dedupRepeated = (kind: string, n: Named) => {
    const slot = slotAt(n);
    if (!repeated.has(slot)) return true;
    const key = `${slot}:${kind}:${n.table}`;
    if (seenRepeated.has(key)) return false;
    seenRepeated.add(key);
    return true;
  };
  const named = (kind: 'read' | 'write' | 'create') => (n: Named): Finding => ({ line: lineAt(n), kind, table: n.table });
  return [
    ...reads.filter((r) => glued(v.piece, r)).map((r): Finding => ({ line: lineAt(r), kind: 'spliced', splice: str.splices[slotAt(r)] ?? '?' })),
    ...minus(reads.filter((r) => !glued(v.piece, r)), known.reads).filter((n) => dedupRepeated('read', n)).map(named('read')),
    ...minus(outside(found.writes), known.writes).filter((n) => dedupRepeated('write', n)).map(named('write')),
    ...minus(outside(found.creates), known.creates).filter((n) => dedupRepeated('create', n)).map(named('create')),
  ];
}

/**
 * 这种整句里别处已经算过的：直接扫外层那段的，和引用本模块常量的那几处单独扫出来的（常量的文字在定义处按同一个主人整句判过；
 * 跨了模块的常量在那边按那边的主人判，这边照算）
 */
function knownIn(site: Site, str: SqlString, v: Variant, scanned: { direct: OwnSqlFacts; options: readonly (Piece[] | undefined)[] }): Known {
  const { direct, options } = scanned;
  const judgedThere = (slot: number) => !!options[slot] && referenceStaysInModule(site.file, site.facts, site.loader, str.spliceNodes[slot]);
  const alone = v.regions.flatMap(([start, end], slot) =>
    judgedThere(slot) ? [scanAlone(v.piece.text.slice(start, end), str.spliceNodes[slot])] : [],
  );
  return {
    reads: [...direct.reads, ...alone.flatMap((a) => a.reads)],
    writes: [...direct.writes, ...alone.flatMap((a) => a.writes)],
    creates: [...direct.creates, ...alone.flatMap((a) => a.creates)],
  };
}

/** 合并多个候选变体的发现：同一变体里同一行出现多次保留次数，不同变体之间按同一键取最大值 */
function mergeVariantFindings(groups: readonly (readonly Finding[])[]): Finding[] {
  const best = new Map<string, { item: Finding; count: number }>();
  for (const list of groups) {
    const here = new Map<string, { item: Finding; count: number }>();
    for (const item of list) {
      const key = JSON.stringify(item);
      here.set(key, { item, count: (here.get(key)?.count ?? 0) + 1 });
    }
    for (const [key, entry] of here) {
      const prev = best.get(key);
      if (!prev || entry.count > prev.count) best.set(key, entry);
    }
  }
  return [...best.values()].flatMap(({ item, count }) => Array.from({ length: count }, () => item));
}

/** covered：还原进整句的那几处拼接，嵌在它们里面的模板已经带着这一句判过，不再单独判 */
export type Judged = { findings: Finding[]; covered: ts.Expression[] };

/**
 * 一段 SQL 文字：拼在表名位置（FROM、JOIN、IN 后，含名字后半截拼的）的各处按还原出来的整句判，判不了的记“表名拼出来”；
 * statement：它是交给读写库函数的整句，拼在别处的也得还原得出来，否则记“SQL 不是本文件写的”。direct 是直接扫这段得到的。
 */
export function judgeString(site: Site, str: SqlString, direct: OwnSqlFacts, statement: boolean): Judged {
  if (!str.spliceNodes.length) return { findings: [], covered: [] };
  const hits = [...direct.dynamicReads, ...direct.inSplices].sort((a, b) => a.at - b.at);
  const slotOf = (hit: DynamicHit) => (hit.expr ? str.spliceNodes.indexOf(hit.expr) : -1);
  const unproven = (hit: DynamicHit): Finding => ({ line: hit.line, kind: 'spliced', splice: hit.splice });
  const hitSlots = new Set(hits.map(slotOf));
  // 拼在写、建的表名位置的照记表名拼出来，不展开（展开了会按写到的表再记一次）
  const mutations = new Set(direct.dynamicMutations.map(slotOf));
  const expanded = statement && provedUserVersion(site, str)
    ? [[literal('1')]]
    : str.spliceNodes.map((node, slot) => (mutations.has(slot) ? undefined : expandAt(site.file, site.facts, site.loader, node)));
  // 不是整句、又没有一处还原得出来：和直接扫的一样，表名位置的照报
  if (!statement && !expanded.some(Boolean)) return { findings: hits.map(unproven), covered: [] };
  const judged = new Set([...hitSlots].filter((slot) => slot >= 0 && expanded[slot]));
  const options = chooseOptions(expanded, judged);
  const variants = reconstruct(str, options).map((v) => ({ v, found: scanVariant(site, str, v) }));
  const findings: Finding[] = hits.flatMap((hit): Finding[] => {
    const slot = slotOf(hit);
    const each = options[slot]
      ? variants.map(({ v, found }) => {
          const read = spanReads(v, found, spanOf(v, slot, hit));
          if (read === undefined) return undefined;
          const tables = v.repeatedSlots.includes(slot) ? [...new Set(read)] : read;
          return tables.map((table): Finding => ({ line: hit.line, kind: 'read', table }));
        })
      : [undefined];
    if (each.some((read) => read === undefined)) return [unproven(hit)];
    return mergeVariantFindings(each.filter((read): read is Finding[] => read !== undefined));
  });
  const { source } = site.facts;
  const slotLine = (slot: number) => source.getLineAndCharacterOfPosition(str.spliceNodes[slot].getStart(source)).line + 1;
  if (statement)
    str.spliceNodes.forEach((node, slot) => {
      if (!hitSlots.has(slot) && !mutations.has(slot) && !options[slot])
        findings.push({ line: slotLine(slot), kind: 'foreign', sql: node.getText(source) });
    });
  const surfacedGroups = variants.map(({ v, found }) => {
    const spans = hits.filter((hit) => options[slotOf(hit)]).map((hit) => spanOf(v, slotOf(hit), hit));
    return surfaced(str, v, { found, known: knownIn(site, str, v, { direct, options }) }, spans, slotLine);
  });
  findings.push(...mergeVariantFindings(surfacedGroups));
  return { findings, covered: str.spliceNodes.filter((_, slot) => options[slot]) };
}

/**
 * 整句交给读库函数的本模块导入片段读到哪些表。'glued'：名字有一截是拼出来的；
 * undefined：不是这种片段、还原不出来、会写库、读不到表。
 */
export function judgeStatement(site: Site, expr: ts.Expression): string[] | 'glued' | undefined {
  const pieces = isImportedFragment(site, expr) ? expandAt(site.file, site.facts, site.loader, expr) : undefined;
  if (!pieces) return undefined;
  const scanned = pieces.map((piece) => ({
    piece,
    found: scanAlone(piece.text, expr),
  }));
  if (scanned.some(({ piece, found }) => found.reads.some((r) => glued(piece, r)))) return 'glued';
  if (scanned.some(({ found }) => found.writes.length || found.creates.length || !found.reads.length)) return undefined;
  const groups = scanned.map(({ piece, found }) => {
    const tables = found.reads.map((r) => r.table);
    return (piece.repeated ? [...new Set(tables)] : tables).map((table): Finding => ({ line: 0, kind: 'read', table }));
  });
  return mergeVariantFindings(groups).map((f) => (f.kind === 'read' ? f.table : ''));
}
