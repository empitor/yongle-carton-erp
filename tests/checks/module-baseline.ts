// 模块修复的基线：几条按终态查的模块检查，现在不合规的逐条记在 tests/checks/module-baseline/<检查>.json，只许变少，清零就是修完。
// 比对按“文件 + 违反什么”配对、同一个键按条数比，不按行号配对：别处改了代码、行号挪了不误报；行号只给人看，更新基线时刷新。
// - 新出现的（基线里没有，或同一个键条数变多）：失败，改代码，不往基线里加。
// - 修好了的（基线里有、现在没了）：也失败，提示跑 npm run modules:baseline -- --update 把基线改小，免得以后再长回去。
// - counts（出口表用）：每个模块一个数，只许变小；变小了同样要更新基线。
// 更新（--update）只许改小、删掉已经没了的，不加新的、不改大；基线文件缺了就报错，不按现在的重建。
// 第一次登记一条新检查才用 --init <检查名> 按现在的生成：文件已经有了、或者这份基线已经进了 main（只是被删了）都报错；分支上做一批时，合进 main 之前还能重建。
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

/** 一条不合规：module 是按哪张模块表算出来的那个模块，what 写清违反什么（不带行号） */
export type Violation = { module: string; file: string; line: number; what: string };
export type Baseline = { entries: Violation[]; counts?: Record<string, number> };

export const BASELINE_DIR = 'tests/checks/module-baseline';
export const baselinePath = (check: string) => BASELINE_DIR + '/' + check + '.json';
const UPDATE = 'npm run modules:baseline -- --update';

const keyOf = (v: Violation) => v.file + ' :: ' + v.what;
const byPlace = (a: Violation, b: Violation) => a.file.localeCompare(b.file) || a.line - b.line || a.what.localeCompare(b.what);
const show = (v: Violation) => v.file + ':' + v.line + '（' + v.module + '）' + v.what;

function grouped(list: Violation[]) {
  const out = new Map<string, Violation[]>();
  for (const v of [...list].sort(byPlace)) out.set(keyOf(v), [...(out.get(keyOf(v)) ?? []), v]);
  return out;
}

/** 和基线比：fresh 新出现的（多出来的那几条），gone 基线里有、现在没了的 */
export function compareEntries(now: Violation[], base: Violation[]) {
  const n = grouped(now);
  const b = grouped(base);
  const fresh: Violation[] = [];
  const gone: Violation[] = [];
  for (const key of new Set([...n.keys(), ...b.keys()])) {
    const a = n.get(key) ?? [];
    const c = b.get(key) ?? [];
    fresh.push(...a.slice(c.length));
    gone.push(...c.slice(a.length));
  }
  return { fresh, gone };
}

/** 每个模块的数和基线比：grown 变大了或基线里没有的模块，shrunk 变小了的 */
export function compareCounts(now: Record<string, number>, base: Record<string, number>) {
  const grown: string[] = [];
  const shrunk: string[] = [];
  for (const m of new Set([...Object.keys(now), ...Object.keys(base)])) {
    const a = now[m] ?? 0;
    const c = base[m];
    if (c === undefined ? a > 0 : a > c) grown.push(m + '：' + (c ?? 0) + ' → ' + a);
    else if (c !== undefined && a < c) shrunk.push(m + '：' + c + ' → ' + a);
  }
  return { grown, shrunk };
}

export function readBaseline(check: string): Baseline {
  const path = baselinePath(check);
  if (!existsSync(path))
    throw new Error(path + ' 不见了：提交过的用 git checkout HEAD -- ' + path + ' 找回；第一次登记这条检查才跑 npm run modules:baseline -- --init ' + check);
  return parseBaseline(readFileSync(path, 'utf8'), path);
}

/** 基线文件的文字 → 基线；格式不对报错（where 写是哪个文件、哪个提交里的） */
export function parseBaseline(text: string, where: string): Baseline {
  const parsed: unknown = JSON.parse(text);
  if (!isBaseline(parsed)) throw new Error(where + ' 的格式不对：要 { entries: [{ module, file, line, what }], counts?: { 模块: 个数 } }');
  return parsed;
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isViolation = (x: unknown): x is Violation =>
  isRecord(x) && typeof x.module === 'string' && typeof x.file === 'string' && typeof x.line === 'number' && typeof x.what === 'string';
const isCounts = (x: unknown): x is Record<string, number> => isRecord(x) && Object.values(x).every((c) => typeof c === 'number');
const isBaseline = (x: unknown): x is Baseline =>
  isRecord(x) && Array.isArray(x.entries) && x.entries.every(isViolation) && (x.counts === undefined || isCounts(x.counts));

/** 和基线比的结果写成给人看的几行；空的就是对得上 */
export function baselineProblems(check: string, now: Violation[], counts?: Record<string, number>): string[] {
  const base = readBaseline(check);
  const { fresh, gone } = compareEntries(now, base.entries);
  const out = [
    ...fresh.map((v) => '新出现的：' + show(v) + '。改代码，不往基线里加'),
    ...gone.map((v) => '已经修好：' + show(v) + '。跑 ' + UPDATE + ' 把基线改小'),
  ];
  if (counts) {
    const { grown, shrunk } = compareCounts(counts, base.counts ?? {});
    out.push(...grown.map((s) => '个数变大：' + s + '。只许变小，改代码'));
    out.push(...shrunk.map((s) => '个数变小：' + s + '。跑 ' + UPDATE + ' 把基线改小'));
  }
  return out;
}

/** 第一次登记一条检查时的基线：照现在的全收。只给 npm run modules:baseline -- --init <检查> 用 */
export function initialBaseline(now: Violation[], counts?: Record<string, number>): Baseline {
  return { entries: [...now].sort(byPlace), ...(counts ? { counts: sortedCounts(counts) } : {}) };
}

/**
 * 一条检查要写的新基线。update：只改小（基线文件必须已经有，缺了就报错，不按现在的重建）；
 * init：第一次登记（基线文件必须还没有）。
 */
export function nextBaseline(
  check: string,
  base: Baseline | undefined,
  how: 'update' | 'init',
  now: Violation[],
  counts?: Record<string, number>,
): Baseline {
  if (how === 'init') {
    if (base) throw new Error(baselinePath(check) + ' 已经有了：--init 只给第一次登记的检查用，修好了用 --update 改小');
    return initialBaseline(now, counts);
  }
  if (!base) throw new Error(baselinePath(check) + ' 不见了：--update 只改小已有的基线，不按现在的重建；先 git checkout HEAD -- ' + baselinePath(check) + ' 找回');
  return shrunkBaseline(base, now, counts);
}

/** 主线（main、origin/main）上这份基线的样子：登记过（带内容）、确实没有、读不出来 */
export type TrustedBaseline = { ref: string } & (
  | { state: 'present'; baseline: Baseline }
  | { state: 'absent' }
  | { state: 'unreadable'; why: string }
);

/** 主线：基线进了它就算登记过了。在分支上做一批时，合进主线之前还能用 --init 重建 */
const MAIN_REFS = ['main', 'origin/main'] as const;
const FULL_REFS: Record<(typeof MAIN_REFS)[number], string> = { main: 'refs/heads/main', 'origin/main': 'refs/remotes/origin/main' };
/** git show-ref --exists 的退出码：2 是这条引用确实没有；0 是有；别的（引用损坏、git 出错）都算读不出来 */
const REF_MISSING = 2;

const gitRaw = (args: string[], cwd?: string) =>
  execFileSync('git', ['--no-replace-objects', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const gitError = (e: unknown) => (e instanceof Error ? e.message.split('\n')[0] : String(e));

/** 有哪几条主线，各指向哪个提交（禁用替换对象）：逐条问，确实没有的跳过，损坏或读不出来的整个报错 */
export function mainCommits(cwd?: string): { ref: string; commit: string }[] {
  return MAIN_REFS.flatMap((ref) => {
    try {
      gitRaw(['show-ref', '--exists', FULL_REFS[ref]], cwd);
    } catch (e) {
      if (typeof e === 'object' && e !== null && 'status' in e && e.status === REF_MISSING) return [];
      throw new Error('读主线引用 ' + ref + ' 失败（' + gitError(e) + '），确认不了主线上登记的基线');
    }
    return [{ ref, commit: gitRaw(['rev-parse', '--verify', FULL_REFS[ref] + '^{commit}'], cwd).trim() }];
  });
}

/** 一条主线上的这份基线（禁用 git replace 替换对象）：ls-tree 成功且没列出来才算“确实没有”，读失败、格式不对都算读不出来 */
export function trustedAt({ ref, commit }: { ref: string; commit: string }, path: string, cwd?: string): TrustedBaseline {
  try {
    if (!gitRaw(['ls-tree', '--name-only', commit, '--', path], cwd).trim()) return { ref, state: 'absent' };
    return { ref, state: 'present', baseline: parseBaseline(gitRaw(['show', commit + ':' + path], cwd), ref + ':' + path) };
  } catch (e) {
    return { ref, state: 'unreadable', why: gitError(e) };
  }
}

const unreadable = (check: string, t: { ref: string; why: string }) =>
  baselinePath(check) + '：读 ' + t.ref + ' 里的这份失败（' + t.why + '），确认不了主线上登记的是什么';

/** --init 只在每条主线上都确实没有这份基线时才许：登记过的、读不出来的、一条主线都找不到的都报（读不出来不当成没有） */
export function initProblems(check: string, trusted: TrustedBaseline[]): string[] {
  if (!trusted.length) return [baselinePath(check) + '：找不到 main，确认不了是不是第一次登记'];
  return trusted.flatMap((t) => {
    if (t.state === 'present') return [baselinePath(check) + ' 已经在 ' + t.ref + ' 里，不是第一次登记：修好了用 --update 改小'];
    return t.state === 'unreadable' ? [unreadable(check, t)] : [];
  });
}

/** 工作区的基线不许比主线上登记过的宽：不加新键、同一个键条数不涨、出口个数不涨（防止连基线一起改大） */
export function trustedProblems(check: string, working: Baseline, trusted: TrustedBaseline[]): string[] {
  if (!trusted.length) return [baselinePath(check) + '：找不到 main，没法和主线上登记的基线比'];
  return trusted.flatMap((t) => {
    if (t.state === 'absent') return [];
    if (t.state === 'unreadable') return [unreadable(check, t)];
    const fresh = compareEntries(working.entries, t.baseline.entries).fresh;
    const grown = compareCounts(working.counts ?? {}, t.baseline.counts ?? {}).grown;
    return [
      ...fresh.map((v) => '比 ' + t.ref + ' 里登记的多出：' + show(v) + '。基线只许变小，改代码，不改基线'),
      ...grown.map((s) => '出口个数比 ' + t.ref + ' 里登记的大：' + s + '。只许变小'),
    ];
  });
}

/** 只改小的新基线：每个键取现在和基线里条数少的那个（行号用现在的），不加新键；counts 取两边小的 */
export function shrunkBaseline(base: Baseline, now: Violation[], counts?: Record<string, number>): Baseline {
  const b = grouped(base.entries);
  const entries = [...grouped(now)].flatMap(([key, list]) => list.slice(0, b.get(key)?.length ?? 0));
  const out: Baseline = { entries: entries.sort(byPlace) };
  if (base.counts && counts) {
    const kept = Object.entries(base.counts).map(([m, c]) => [m, Math.min(c, counts[m] ?? 0)] as const);
    out.counts = sortedCounts(Object.fromEntries(kept.filter(([, c]) => c > 0)));
  }
  return out;
}

const sortedCounts = (c: Record<string, number>) => Object.fromEntries(Object.entries(c).sort(([a], [b]) => a.localeCompare(b)));

/** 解析 scripts/module-baseline.ts 的命令行参数：缺检查名、互斥或多余参数在扫描和写入前即报错 */
export type BaselineAction = { mode: 'check' } | { mode: 'update' } | { mode: 'init'; check: string };
export function parseBaselineArgs(argv: readonly string[], validChecks: readonly string[]): BaselineAction {
  if (!argv.length) return { mode: 'check' };
  if (argv.length === 1 && argv[0] === '--update') return { mode: 'update' };
  if (argv[0] === '--init') {
    const check = argv[1];
    if (argv.length !== 2 || !check || !validChecks.includes(check))
      throw new Error('--init 后面必须写且只写一条检查的名字：' + validChecks.join('、'));
    return { mode: 'init', check };
  }
  throw new Error('不认的参数：' + argv.join(' ') + '（只支持无参数、--update 或 --init <检查名>）');
}

/** 写基线：一条一行，改动看得清 */
export function writeBaseline(check: string, baseline: Baseline) {
  mkdirSync(BASELINE_DIR, { recursive: true });
  const lines = baseline.entries.map((v) => '    ' + JSON.stringify(v));
  const counts = baseline.counts ? ',\n  "counts": ' + JSON.stringify(baseline.counts, null, 2).replace(/\n/g, '\n  ') : '';
  writeFileSync(baselinePath(check), '{\n  "entries": [\n' + lines.join(',\n') + (lines.length ? '\n' : '') + '  ]' + counts + '\n}\n');
}
