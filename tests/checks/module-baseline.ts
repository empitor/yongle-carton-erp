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
export const followupBaseline = {
  sharedEntries: 'shared-entries',
  serverUses: 'server-uses',
  coreWeb: 'core-web-clean',
  tableNames: 'table-names',
  testEntries: 'test-entries',
  sockets: 'sockets',
  sharedOneSide: 'shared-one-side',
  coreSharedOwner: 'core-shared-owner',
} as const;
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

/**
 * 模块拆并或跨模块搬迁出口的精确迁移声明（docs/架构/模块规则.md）：
 * - from：主线（main）迁前这几个模块的精确出口数，全部吻合时才激活，合进 main 后自动失效；
 * - to：迁后这几个模块允许的精确出口上限，组内总和必须 <= sum(from)。
 * 激活时把 main 基线中这几个模块换算成 to 后，再对全站逐模块严格比对，既堵住同组内无关增长，又保证合入 main 后同一提交不报红。
 */
export type ExportMigration = {
  readonly from: Readonly<Record<string, number>>;
  readonly to: Readonly<Record<string, number>>;
};

const sumValues = (counts: Readonly<Record<string, number>>) =>
  Object.values(counts).reduce((sum, n) => sum + n, 0);

/** 核对迁移表自身合法：模块不跨条重复、迁前非空、每条迁后总和不超过迁前总和 */
function validateMigrations(migrations: readonly ExportMigration[]) {
  const seen = new Set<string>();
  for (const m of migrations) {
    const fromKeys = Object.keys(m.from);
    if (!fromKeys.length) throw new Error('出口迁移的 from 不能为空');
    const allKeys = new Set([...fromKeys, ...Object.keys(m.to)]);
    for (const k of allKeys) {
      if (seen.has(k)) throw new Error('出口迁移里模块 ' + k + ' 出现了不止一次，每家只许进一条迁移');
      seen.add(k);
    }
    if (sumValues(m.to) > sumValues(m.from))
      throw new Error('出口迁移后合计（' + sumValues(m.to) + '）超过了迁移前合计（' + sumValues(m.from) + '）');
  }
}

/**
 * 若 base 精确匹配某条迁移的 from（且新模块在 base 里为 0），按该迁移把 base 换算成迁后等价基线；
 * 合进 main 后 base 已不再匹配 from，自动原样返回 base，恢复纯逐模块比较。
 */
export function migratedCounts(
  base: Readonly<Record<string, number>>,
  migrations: readonly ExportMigration[] = [],
): Record<string, number> {
  if (!migrations.length) return { ...base };
  validateMigrations(migrations);
  const out: Record<string, number> = { ...base };
  for (const m of migrations) {
    const matchesFrom = Object.entries(m.from).every(([k, v]) => (base[k] ?? 0) === v);
    const newModulesEmpty = Object.keys(m.to)
      .filter((k) => !(k in m.from))
      .every((k) => (base[k] ?? 0) === 0);
    if (!matchesFrom || !newModulesEmpty) continue;
    for (const k of Object.keys(m.from)) delete out[k];
    for (const [k, v] of Object.entries(m.to)) if (v > 0) out[k] = v;
  }
  return out;
}

/**
 * 用户批准抬高一个模块出口上限的登记（docs/架构/模块规则.md）：approved 写用户原话和日期（如“用户 2026-12-06：可以，抬到 6”）。
 * 只在主线基线里这个模块还小于 to 时生效，把这个模块的有效上限当成 to；合进主线（基线已 >= to）后自动失效。
 */
export type ApprovedRaise = { readonly module: string; readonly to: number; readonly approved: string };

/** 核对批准登记自身合法：approved 不能空，一个模块只许一条，不和迁移表同一模块重叠 */
function validateRaises(raises: readonly ApprovedRaise[], migrations: readonly ExportMigration[]) {
  const migrated = new Set(migrations.flatMap((m) => [...Object.keys(m.from), ...Object.keys(m.to)]));
  const seen = new Set<string>();
  for (const r of raises) {
    if (!r.approved.trim()) throw new Error('批准抬上限的 ' + r.module + ' 没写用户原话（approved 不能空）');
    if (seen.has(r.module)) throw new Error('批准抬上限里模块 ' + r.module + ' 出现了不止一次，每家只许一条');
    if (migrated.has(r.module)) throw new Error('批准抬上限的 ' + r.module + ' 也在出口迁移里，同一个模块只许走一条');
    seen.add(r.module);
  }
}

/** 主线基线换算成有效上限：先按迁移表换算，再按批准登记把还小于 to 的模块抬到 to */
function effectiveCounts(
  base: Readonly<Record<string, number>>,
  migrations: readonly ExportMigration[],
  raises: readonly ApprovedRaise[],
): Record<string, number> {
  const out = migratedCounts(base, migrations);
  if (!raises.length) return out;
  validateRaises(raises, migrations);
  for (const r of raises) if ((base[r.module] ?? 0) < r.to) out[r.module] = r.to;
  return out;
}

/**
 * 每个模块的数和基线逐模块比：grown 变大了或基线里没有的模块，shrunk 变小了的；migrations 仅在 base 精确匹配迁前快照时换算基线，
 * raises 只在 base 里那个模块还小于批准的上限时抬高
 */
export function compareCounts(
  now: Record<string, number>,
  base: Record<string, number>,
  migrations: readonly ExportMigration[] = [],
  raises: readonly ApprovedRaise[] = [],
) {
  const grown: string[] = [];
  const shrunk: string[] = [];
  const effective = effectiveCounts(base, migrations, raises);
  for (const m of new Set([...Object.keys(now), ...Object.keys(effective)])) {
    const a = now[m] ?? 0;
    const c = effective[m];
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
/** 出口个数基线的附加选项：各模块当前出口数、精确迁移表、按主线换算的各模块上限 */
export type CountOptions = {
  counts?: Record<string, number>;
  migrations?: readonly ExportMigration[];
  ceiling?: Record<string, number>;
};

export function nextBaseline(
  check: string,
  base: Baseline | undefined,
  how: 'update' | 'init',
  now: Violation[],
  options?: CountOptions,
): Baseline {
  if (how === 'init') {
    if (base) throw new Error(baselinePath(check) + ' 已经有了：--init 只给第一次登记的检查用，修好了用 --update 改小');
    return initialBaseline(now, options?.counts);
  }
  if (!base) throw new Error(baselinePath(check) + ' 不见了：--update 只改小已有的基线，不按现在的重建；先 git checkout HEAD -- ' + baselinePath(check) + ' 找回');
  return shrunkBaseline(base, now, options);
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

type MainCommit = { ref: string; commit: string };

/** 有哪几条主线，各指向哪个提交（禁用替换对象）：逐条问有没有，确实没有的跳过，损坏或读不出来的整个报错；有的一次解析成提交 */
export function mainCommits(cwd?: string): MainCommit[] {
  const refs = MAIN_REFS.filter((ref) => {
    try {
      gitRaw(['show-ref', '--exists', FULL_REFS[ref]], cwd);
      return true;
    } catch (e) {
      if (typeof e === 'object' && e !== null && 'status' in e && e.status === REF_MISSING) return false;
      throw new Error('读主线引用 ' + ref + ' 失败（' + gitError(e) + '），确认不了主线上登记的基线');
    }
  });
  if (!refs.length) return [];
  const commits = gitRaw(['rev-parse', ...refs.map((ref) => FULL_REFS[ref] + '^{commit}')], cwd).trim().split('\n');
  if (commits.length !== refs.length) throw new Error('读主线引用 ' + refs.join('、') + ' 失败（解析出 ' + commits.length + ' 个提交）');
  return refs.map((ref, i) => ({ ref, commit: commits[i] }));
}

/** 一次 cat-file --batch 读出几个“提交:路径”的内容（禁用替换对象）；不是文件、读不到的回原因 */
function catFiles(names: string[], cwd?: string): Map<string, { text: string } | { why: string }> {
  const out = execFileSync('git', ['--no-replace-objects', 'cat-file', '--batch'], {
    cwd,
    input: names.map((n) => n + '\n').join(''),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const read = new Map<string, { text: string } | { why: string }>();
  let at = 0;
  for (const name of names) {
    const end = out.indexOf(0x0a, at);
    if (end < 0) throw new Error('git cat-file 的输出不完整');
    const header = out.toString('utf8', at, end);
    at = end + 1;
    const head = /^[0-9a-f]+ (\w+) (\d+)$/.exec(header);
    if (!head) {
      read.set(name, { why: header });
      continue;
    }
    const size = Number(head[2]);
    read.set(name, head[1] === 'blob' ? { text: out.toString('utf8', at, at + size) } : { why: name + ' 不是文件（' + head[1] + '）' });
    at += size + 1;
  }
  return read;
}

/**
 * 几条主线上的几份基线（禁用 git replace 替换对象），回 [第几份][第几条主线]。每条主线一次 ls-tree、全部内容一次 cat-file：
 * ls-tree 成功且没列出来才算“确实没有”，读失败、格式不对都算读不出来
 */
export function trustedBaselines(mains: MainCommit[], paths: string[], cwd?: string): TrustedBaseline[][] {
  const listed = new Map(
    mains.map(({ commit }): [string, Set<string> | { why: string }] => {
      try {
        return [commit, new Set(gitRaw(['ls-tree', '-z', '--name-only', commit, '--', ...paths], cwd).split('\0'))];
      } catch (e) {
        return [commit, { why: gitError(e) }];
      }
    }),
  );
  // 列出了这个路径本身，或它下面的（几个路径一起问时，是目录的会被展开）
  const inTree = (names: Set<string>, path: string) => names.has(path) || [...names].some((n) => n.startsWith(path + '/'));
  const wanted = [...new Set(mains.flatMap(({ commit }) => paths.flatMap((path) => {
    const names = listed.get(commit);
    return names instanceof Set && inTree(names, path) ? [commit + ':' + path] : [];
  })))];
  let contents: Map<string, { text: string } | { why: string }> | { why: string } = new Map();
  try {
    if (wanted.length) contents = catFiles(wanted, cwd);
  } catch (e) {
    contents = { why: gitError(e) };
  }
  return paths.map((path) =>
    mains.map(({ ref, commit }): TrustedBaseline => {
      const names = listed.get(commit);
      if (!(names instanceof Set)) return { ref, state: 'unreadable', why: names?.why ?? '' };
      if (!inTree(names, path)) return { ref, state: 'absent' };
      const got = contents instanceof Map ? contents.get(commit + ':' + path) : contents;
      if (!got || 'why' in got) return { ref, state: 'unreadable', why: got?.why ?? '' };
      try {
        return { ref, state: 'present', baseline: parseBaseline(got.text, ref + ':' + path) };
      } catch (e) {
        return { ref, state: 'unreadable', why: gitError(e) };
      }
    }),
  );
}

/** 一条主线上的一份基线，判定同 trustedBaselines */
export const trustedAt = (main: MainCommit, path: string, cwd?: string): TrustedBaseline =>
  trustedBaselines([main], [path], cwd)[0][0];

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

/** 由各条主线基线、精确迁移表和批准登记算出更新时每个模块的允许上限（取各条主线换算结果中的最小值）；主线无已登记基线返回 undefined */
export function migratedCeiling(
  trusted: TrustedBaseline[],
  migrations: readonly ExportMigration[] = [],
  raises: readonly ApprovedRaise[] = [],
): Record<string, number> | undefined {
  const present = trusted.filter((t): t is Extract<TrustedBaseline, { state: 'present' }> => t.state === 'present' && !!t.baseline.counts);
  if (!present.length) return undefined;
  const tables = present.map((t) => effectiveCounts(t.baseline.counts ?? {}, migrations, raises));
  const out: Record<string, number> = {};
  for (const m of new Set(tables.flatMap((t) => Object.keys(t)))) {
    const min = Math.min(...tables.map((t) => t[m] ?? 0));
    if (min > 0) out[m] = min;
  }
  return out;
}

/** 工作区的基线不许比主线上登记过的宽：不加新键、同一个键条数不涨、出口个数不涨（防止连基线一起改大） */
export function trustedProblems(
  check: string,
  working: Baseline,
  trusted: TrustedBaseline[],
  migrations: readonly ExportMigration[] = [],
  raises: readonly ApprovedRaise[] = [],
): string[] {
  if (!trusted.length) return [baselinePath(check) + '：找不到 main，没法和主线上登记的基线比'];
  return trusted.flatMap((t) => {
    if (t.state === 'absent') return [];
    if (t.state === 'unreadable') return [unreadable(check, t)];
    const fresh = compareEntries(working.entries, t.baseline.entries).fresh;
    const grown = compareCounts(working.counts ?? {}, t.baseline.counts ?? {}, migrations, raises).grown;
    return [
      ...fresh.map((v) => '比 ' + t.ref + ' 里登记的多出：' + show(v) + '。基线只许变小，改代码，不改基线'),
      ...grown.map((s) => '出口个数比 ' + t.ref + ' 里登记的大：' + s + '。只许变小'),
    ];
  });
}

/** 只改小的新基线：每个键取现在和基线里条数少的那个（行号用现在的），不加新键；counts 逐模块取工作区已有上限、主线上限与现在三者中最小的，绝不把已收窄的调大 */
export function shrunkBaseline(
  base: Baseline,
  now: Violation[],
  options?: CountOptions,
): Baseline {
  const b = grouped(base.entries);
  const entries = [...grouped(now)].flatMap(([key, list]) => list.slice(0, b.get(key)?.length ?? 0));
  const out: Baseline = { entries: entries.sort(byPlace) };
  const counts = options?.counts;
  if (base.counts && counts) {
    const effectiveBase = migratedCounts(base.counts, options?.migrations);
    const ceiling = options?.ceiling;
    const next: Record<string, number> = {};
    for (const [m, c] of Object.entries(effectiveBase)) {
      const cap = ceiling ? Math.min(c, ceiling[m] ?? 0) : c;
      const kept = Math.min(cap, counts[m] ?? 0);
      if (kept > 0) next[m] = kept;
    }
    out.counts = sortedCounts(next);
  }
  return out;
}

const sortedCounts = (c: Record<string, number>) => Object.fromEntries(Object.entries(c).sort(([a], [b]) => a.localeCompare(b)));

/** 单条检查用于计划写入的输入 */
type BaselinePlanItem = {
  check: string;
  base: Baseline | undefined;
  trusted: TrustedBaseline[];
  entries: Violation[];
  counts?: Record<string, number>;
  migrations?: readonly ExportMigration[];
  raises?: readonly ApprovedRaise[];
};

/**
 * 计算 --update / --init 要写的新基线（全部先校验，任一条超额或违规就整体抛错、一份都不写）：
 * --update 时实测出口个数超过收窄后的上限（含同组借额度增长或已收窄基线回弹）当场拒绝。
 */
function planBaselineWrites(
  items: readonly BaselinePlanItem[],
  how: 'update' | 'init',
): [string, Baseline][] {
  return items.map((item): [string, Baseline] => {
    const migrations = item.migrations ?? [];
    const raises = item.raises ?? [];
    const problems =
      how === 'init'
        ? initProblems(item.check, item.trusted)
        : item.base
          ? trustedProblems(item.check, { entries: item.base.entries }, item.trusted)
          : [];
    if (problems.length) throw new Error(problems.join('\n'));
    const ceiling = item.counts ? migratedCeiling(item.trusted, migrations, raises) : undefined;
    const next = nextBaseline(item.check, item.base, how, item.entries, {
      counts: item.counts,
      migrations,
      ceiling,
    });
    if (how === 'update') {
      const grown = item.counts ? compareCounts(item.counts, next.counts ?? {}).grown : [];
      const nextProblems = [
        ...trustedProblems(item.check, next, item.trusted, migrations, raises),
        ...grown.map((s) => '出口个数变大：' + s + '。只许变小，改代码'),
      ];
      if (nextProblems.length) throw new Error(nextProblems.join('\n'));
    }
    return [item.check, next];
  });
}

/** 先算出并核对全部新基线，全部通过后才逐条调用 write 落盘；任一条失败则抛错且 write 调用次数为 0 */
export function applyBaselineWrites(
  items: readonly BaselinePlanItem[],
  how: 'update' | 'init',
  write: (check: string, baseline: Baseline) => void = writeBaseline,
): [string, Baseline][] {
  const planned = planBaselineWrites(items, how);
  for (const [check, baseline] of planned) write(check, baseline);
  return planned;
}

/** 解析 scripts/module-baseline.ts 的命令行参数：缺检查名、互斥或多余参数在扫描和写入前即报错 */
export type BaselineAction = { mode: 'check' } | { mode: 'update'; check?: string } | { mode: 'init'; check: string };
export function parseBaselineArgs(argv: readonly string[], validChecks: readonly string[]): BaselineAction {
  if (!argv.length) return { mode: 'check' };
  if (argv.length === 1 && argv[0] === '--update') return { mode: 'update' };
  if (argv.length === 2 && argv[0] === '--update' && validChecks.includes(argv[1]))
    return { mode: 'update', check: argv[1] };
  if (argv[0] === '--init') {
    const check = argv[1];
    if (argv.length !== 2 || !check || !validChecks.includes(check))
      throw new Error('--init 后面必须写且只写一条检查的名字：' + validChecks.join('、'));
    return { mode: 'init', check };
  }
  throw new Error('不认的参数：' + argv.join(' ') + '（只支持无参数、--update [检查名] 或 --init <检查名>）');
}

/** 写基线：一条一行，改动看得清 */
export function writeBaseline(check: string, baseline: Baseline) {
  mkdirSync(BASELINE_DIR, { recursive: true });
  const lines = baseline.entries.map((v) => '    ' + JSON.stringify(v));
  const counts = baseline.counts ? ',\n  "counts": ' + JSON.stringify(baseline.counts, null, 2).replace(/\n/g, '\n  ') : '';
  writeFileSync(baselinePath(check), '{\n  "entries": [\n' + lines.join(',\n') + (lines.length ? '\n' : '') + '  ]' + counts + '\n}\n');
}
