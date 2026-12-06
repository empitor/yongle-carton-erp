// 守基线工具本身（tests/checks/module-baseline.ts）：新出现的、修好没改小的都报；更新只改小、不加新的、不改大；
// 已登记的基线文件缺了，--update 不按现在的重建，--init 只给还没有基线的新检查用。
// 被拦了先想：基线是只许变小的棘轮，不要为了让它过去改这里的判定。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  applyBaselineWrites,
  baselinePath,
  compareCounts,
  compareEntries,
  followupBaseline,
  initProblems,
  mainCommits,
  migratedCeiling,
  migratedCounts,
  nextBaseline,
  parseBaselineArgs,
  readBaseline,
  trustedAt,
  trustedBaselines,
  trustedProblems,
  type ApprovedRaise,
  type Baseline,
  type ExportMigration,
  type Violation,
} from './module-baseline.js';
import { baselineMoves, movedBaseline, movedTrusted, movesProblems, type BaselineMove } from './module-baseline-moves.js';

const v = (file: string, what: string, line = 1): Violation => ({ module: '单据流转', file, line, what });
const base: Baseline = {
  entries: [v('modules/flow/server/a.ts', '读 customers（客户产品订单）', 3), v('modules/flow/server/a.ts', '读 customers（客户产品订单）', 9)],
  counts: { 单据流转: 5 },
};

test('和基线比：同一个键多出来的、新的键算新出现的，少了的算修好的；行号挪了不算', () => {
  const moved = [v('modules/flow/server/a.ts', '读 customers（客户产品订单）', 30), v('modules/flow/server/a.ts', '读 customers（客户产品订单）', 40)];
  assert.deepEqual(compareEntries(moved, base.entries), { fresh: [], gone: [] });
  const more = [...moved, v('modules/flow/server/a.ts', '读 customers（客户产品订单）', 50), v('modules/flow/server/b.ts', '读 orders（客户产品订单）')];
  assert.equal(compareEntries(more, base.entries).fresh.length, 2);
  assert.equal(compareEntries(moved.slice(1), base.entries).gone.length, 1);
  assert.deepEqual(compareCounts({ 单据流转: 6, 财务: 1 }, { 单据流转: 5 }).grown, ['单据流转：5 → 6', '财务：0 → 1']);
  assert.deepEqual(compareCounts({ 单据流转: 4 }, { 单据流转: 5 }).shrunk, ['单据流转：5 → 4']);
});

test('--update 只改小：新出现的不收、条数不涨、个数不涨，行号用现在的', () => {
  const now = [v('modules/flow/server/a.ts', '读 customers（客户产品订单）', 7), v('modules/flow/server/b.ts', '读 orders（客户产品订单）')];
  const next = nextBaseline('own-tables', base, 'update', now, { counts: { 单据流转: 9, 财务: 2 } });
  assert.deepEqual(next.entries, [v('modules/flow/server/a.ts', '读 customers（客户产品订单）', 7)]);
  assert.deepEqual(next.counts, { 单据流转: 5 });
  assert.deepEqual(nextBaseline('own-tables', base, 'update', [], { counts: { 单据流转: 3 } }).counts, { 单据流转: 3 });
});

test('基线文件缺了 --update 报错、不按现在的重建；--init 只给还没有基线的检查', () => {
  const now = [v('modules/flow/server/b.ts', '读 orders（客户产品订单）')];
  assert.throws(() => nextBaseline('own-tables', undefined, 'update', now), /不按现在的重建/);
  assert.throws(() => nextBaseline('own-tables', base, 'init', now), /只给第一次登记/);
  assert.deepEqual(nextBaseline('own-tables', undefined, 'init', now, { counts: { 单据流转: 1 } }), { entries: now, counts: { 单据流转: 1 } });
});

test('--init 只在每条主线上都确实没有这份基线时才许：登记过的、读不出来的、找不到主线的都报', () => {
  assert.deepEqual(initProblems('own-tables', [{ ref: 'main', state: 'absent' }, { ref: 'origin/main', state: 'absent' }]), []);
  assert.match(initProblems('own-tables', [{ ref: 'main', state: 'present', baseline: base }])[0], /已经在 main 里/);
  // 本地 main 落后：本地没有，origin/main 上已经有了
  assert.match(initProblems('own-tables', [{ ref: 'main', state: 'absent' }, { ref: 'origin/main', state: 'present', baseline: base }])[0], /origin\/main/);
  assert.match(initProblems('own-tables', [{ ref: 'main', state: 'unreadable', why: 'I/O 出错' }])[0], /读 main 里的这份失败/);
  assert.match(initProblems('own-tables', [])[0], /找不到 main/);
});

test('工作区的基线不许比主线上登记的宽：连违规带基线一起改大也拦；变小、主线上还没有的不拦', () => {
  const trusted = [{ ref: 'main', state: 'present' as const, baseline: base }];
  const widened: Baseline = { entries: [...base.entries, v('modules/flow/server/b.ts', '读 orders（客户产品订单）')], counts: { 单据流转: 7 } };
  const problems = trustedProblems('own-tables', widened, trusted);
  assert.equal(problems.length, 2);
  assert.match(problems[0], /比 main 里登记的多出/);
  assert.match(problems[1], /单据流转：5 → 7/);
  assert.deepEqual(trustedProblems('own-tables', { entries: base.entries.slice(1), counts: { 单据流转: 4 } }, trusted), []);
  assert.deepEqual(trustedProblems('own-tables', widened, [{ ref: 'main', state: 'absent' }]), []);
  assert.match(trustedProblems('own-tables', base, [{ ref: 'main', state: 'unreadable', why: 'x' }])[0], /读 main 里的这份失败/);
});

test('读主线基线禁用 git replace：替换对象把 main 换到没有基线的旧树时，仍读到原树基线并拦住放宽和重建', () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'erp-baseline-git-'));
  const git = (args: string[], input?: string) =>
    execFileSync('git', args, { cwd: dir.path, input, encoding: 'utf8', stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] }).trim();
  const rel = baselinePath('own-tables');
  const body = JSON.stringify(base, null, 2) + '\n';
  const bodyBytes = Buffer.byteLength(body);
  git(['init', '-b', 'main']);
  git(
    ['fast-import', '--quiet'],
    [
      'commit refs/heads/main', 'mark :1', 'committer t <t@e> 1700000000 +0000', 'data 5', 'empty',
      'M 100644 inline README.md', 'data 5', 'init\n',
      'commit refs/heads/main', 'mark :2', 'committer t <t@e> 1700000001 +0000', 'data 4', 'base', 'from :1',
      `M 100644 inline ${rel}`, `data ${bodyBytes}`, body, '',
    ].join('\n'),
  );
  git(['replace', 'main', 'main~1']);
  const mains = mainCommits(dir.path);
  assert.equal(mains.length, 1);
  const trusted = [trustedAt(mains[0], rel, dir.path)];
  assert.equal(trusted[0].state, 'present');
  assert.equal(initProblems('own-tables', trusted).length, 1);
  const widened: Baseline = { entries: [...base.entries, v('modules/flow/server/b.ts', '读 orders（客户产品订单）')], counts: { 单据流转: 7 } };
  assert.equal(trustedProblems('own-tables', widened, trusted).length, 2);
});

test('出口精确迁移表：匹配迁前主线才换算、同组无关增长照拦、合入主线后自动失活不报红', () => {
  const migrations: ExportMigration[] = [
    { from: { 识别导入: 21 }, to: { 识别导入: 15, 收件箱: 6 } },
    { from: { '共用-基础': 266, '共用-业务': 285, '共用-助手': 67 }, to: { '共用-基础': 180, '共用-业务': 340, '共用-账号': 20, '共用-助手': 68 } },
  ];
  const prev = { 识别导入: 21, '共用-基础': 266, '共用-业务': 285, '共用-助手': 67, 财务: 2 };
  const prevBase: Baseline = { entries: [], counts: prev };
  const split = { 识别导入: 15, 收件箱: 6, '共用-基础': 180, '共用-业务': 340, '共用-账号': 20, '共用-助手': 68, 财务: 2 };
  const splitBase: Baseline = { entries: [], counts: split };

  // 合入前：旧 main 精确匹配 from → 换算为 to 后逐模块严卡，合法迁移通过
  assert.deepEqual(compareCounts(split, prev, migrations).grown, []);
  const trustedBefore = [{ ref: 'main', state: 'present' as const, baseline: prevBase }];
  assert.deepEqual(trustedProblems('exports', splitBase, trustedBefore, migrations), []);

  // 同组内借“共用-基础”少 1 个、让“共用-助手”无关涨 1 个（68 → 69）：哪怕合计没涨，逐模块依然拦下！
  const sneaky = { ...split, '共用-基础': 179, '共用-助手': 69 };
  assert.deepEqual(compareCounts(sneaky, prev, migrations).grown, ['共用-助手：68 → 69']);
  assert.equal(trustedProblems('exports', { entries: [], counts: sneaky }, trustedBefore, migrations).length, 1);

  // 未登记的新模块或超过迁移上限的模块照拦
  const over = { ...split, 收件箱: 7, 杂项: 1 };
  assert.deepEqual(compareCounts(over, prev, migrations).grown, ['收件箱：6 → 7', '杂项：0 → 1']);

  // --update 用 migrations + migratedCeiling 算上限：只允许落到精确迁移上限以内，且实测超额时当场检出不放行
  const ceiling = migratedCeiling(trustedBefore, migrations);
  assert.deepEqual(nextBaseline('exports', prevBase, 'update', [], { counts: split, migrations, ceiling }).counts, {
    财务: 2, '共用-基础': 180, '共用-业务': 340, '共用-账号': 20, '共用-助手': 68, 识别导入: 15, 收件箱: 6,
  });
  const sneakyNext = nextBaseline('exports', prevBase, 'update', [], { counts: sneaky, migrations, ceiling });
  assert.equal(sneakyNext.counts?.['共用-助手'], 68);
  assert.deepEqual(compareCounts(sneaky, sneakyNext.counts ?? {}).grown, ['共用-助手：68 → 69']);
  const overNext = nextBaseline('exports', prevBase, 'update', [], { counts: over, migrations, ceiling });
  assert.equal(overNext.counts?.['杂项'], undefined);
  assert.deepEqual(compareCounts(over, overNext.counts ?? {}).grown, ['收件箱：6 → 7', '杂项：0 → 1']);

  // 已收窄的工作区基线绝不会被 --update 调大（哪怕主线/迁移上限更高）
  const alreadyShrunk: Baseline = { entries: [], counts: { ...split, '共用-助手': 67, 财务: 1 } };
  const rebound = { ...split, '共用-助手': 68, 财务: 2 };
  const keptNarrow = nextBaseline('exports', alreadyShrunk, 'update', [], { counts: rebound, migrations, ceiling });
  assert.equal(keptNarrow.counts?.['共用-助手'], 67);
  assert.equal(keptNarrow.counts?.['财务'], 1);

  // 更新入口（applyBaselineWrites，即 scripts/module-baseline.ts 实际落盘路径）整批校验：任一失败则写入回调调用 0 次
  const threeOk = ['own-tables', 'core-clean', 'own-apis'].map((check) => ({
    check,
    base,
    trusted: [{ ref: 'main', state: 'present' as const, baseline: base }],
    entries: [],
  }));
  const okWritten: string[] = [];
  applyBaselineWrites(
    [...threeOk, { check: 'exports', base: prevBase, trusted: trustedBefore, entries: [], counts: split, migrations }],
    'update',
    (check) => void okWritten.push(check),
  );
  assert.deepEqual(okWritten, ['own-tables', 'core-clean', 'own-apis', 'exports']);
  const badCases: [string, Parameters<typeof applyBaselineWrites>[0][number], RegExp][] = [
    ['同组借额度增长', { check: 'exports', base: prevBase, trusted: trustedBefore, entries: [], counts: sneaky, migrations }, /出口个数变大：共用-助手：68 → 69/],
    ['已收窄基线回弹', { check: 'exports', base: alreadyShrunk, trusted: trustedBefore, entries: [], counts: rebound, migrations }, /出口个数变大：共用-助手：67 → 68/],
  ];
  for (const [label, item, pattern] of badCases) {
    const written: string[] = [];
    assert.throws(
      () => applyBaselineWrites([...threeOk, item], 'update', (check) => void written.push(check)),
      pattern,
      label,
    );
    assert.deepEqual(written, [], label + ' 时四份基线都不得写入');
  }

  // 模拟合入 main 后（main === splitBase）：不再匹配 from，迁移自动失活，同一版本通过、后续单模块增长立刻拦截
  const trustedAfter = [{ ref: 'main', state: 'present' as const, baseline: splitBase }];
  assert.deepEqual(migratedCounts(split, migrations), split);
  assert.deepEqual(trustedProblems('exports', splitBase, trustedAfter, migrations), []);
  assert.equal(trustedProblems('exports', { entries: [], counts: sneaky }, trustedAfter, migrations).length, 1);

  // 迁移表自身不合法（迁后总和超迁前、跨条重复模块）直接报错
  assert.throws(() => compareCounts(split, prev, [{ from: { 识别导入: 21 }, to: { 识别导入: 15, 收件箱: 7 } }]), /超过了迁移前合计/);
  assert.throws(
    () => compareCounts(split, prev, [{ from: { 识别导入: 21 }, to: { 识别导入: 15, 收件箱: 6 } }, { from: { 收件箱: 6 }, to: { 收件箱: 5 } }]),
    /不止一次/,
  );
});

test('基线搬家表：主线还记旧路径时逐文件换到新路径再比，只换路径不放宽，合进主线后自动失效', () => {
  const OLD = 'server/flow/a.ts';
  const NEW = 'modules/flow/server/a.ts';
  const moves: BaselineMove[] = [{ from: OLD, to: NEW }];
  const oldMain: Baseline = { entries: [v(OLD, '读 customers（客户产品订单）', 3), v('server/flow/c.ts', '读 orders（客户产品订单）')] };
  const before = [movedTrusted({ ref: 'main', state: 'present' as const, baseline: oldMain }, moves)];
  // 同一条存量跟着文件搬家：不算多出；没登记的文件不跟着换，原路径照样比
  assert.deepEqual(trustedProblems('own-tables', { entries: [v(NEW, '读 customers（客户产品订单）', 30)] }, before), []);
  assert.deepEqual(movedBaseline(oldMain, moves).entries.map((e) => e.file), [NEW, 'server/flow/c.ts']);
  // 搬家后同一个文件多一条、换个违反什么、记到没登记的新文件：都算多出
  const sneaky: Baseline = {
    entries: [
      v(NEW, '读 customers（客户产品订单）'), v(NEW, '读 customers（客户产品订单）'), v(NEW, '读 orders（客户产品订单）'),
      v('modules/flow/server/c.ts', '读 orders（客户产品订单）'),
    ],
  };
  assert.equal(trustedProblems('own-tables', sneaky, before).length, 3);
  // 合进主线后主线记的已是新路径：表不再命中，原样比；没有、读不出来的主线原样返回
  const merged: Baseline = { entries: [v(NEW, '读 customers（客户产品订单）')] };
  assert.deepEqual(movedBaseline(merged, moves), merged);
  assert.deepEqual(movedTrusted({ ref: 'main', state: 'absent' }, moves), { ref: 'main', state: 'absent' });
  // 表自己不对（新旧一样、重复登记、接力搬）直接报错；旧路径还在、新路径不在都报
  for (const [bad, why] of [
    [[{ from: OLD, to: OLD }], /新旧路径一样/],
    [[...moves, { from: OLD, to: 'x.ts' }], /不止一次/],
    [[...moves, { from: NEW, to: 'x.ts' }], /接力/],
  ] as const) assert.throws(() => movedBaseline(oldMain, bad), why);
  assert.deepEqual(movesProblems(moves, (f) => f === NEW), []);
  assert.equal(movesProblems(moves, (f) => f === OLD).length, 2);
});

const movedChecks = ['own-tables', 'core-clean', 'own-apis'];
const addedChecks = Object.values(followupBaseline);

function mainBaselineProblems(checks: readonly string[]) {
  const trusted = trustedBaselines(mainCommits(), checks.map(baselinePath));
  return checks.flatMap((check, i) => trustedProblems(check, readBaseline(check), trusted[i].map((t) => movedTrusted(t))));
}

test('项目里的搬家表对得上实际文件、条条用得上', () => {
  assert.deepEqual(movesProblems(), []);
  const kept = new Set([...movedChecks, ...addedChecks].flatMap((check) => readBaseline(check).entries.map((e) => e.file)));
  assert.deepEqual(baselineMoves.filter((m) => !kept.has(m.to)).map((m) => m.from + ' → ' + m.to), [], '这几个文件的存量都修完了，从搬家表删掉');
});

test('原有按条目的基线换路径后不比主线登记的宽', () => {
  assert.deepEqual(mainBaselineProblems(movedChecks), [], '整个文件搬家才在 module-baseline-moves.ts 登记旧路径 → 新路径');
});

test('补齐模块检查后登记的基线都不比主线上已有的宽', () => {
  assert.deepEqual(mainBaselineProblems(addedChecks), [], '基线只许变小');
});

test('基线命令行参数：缺检查名的 --init、未知参数、互斥或多余参数一律在写前报错', () => {
  const valid = ['own-tables', 'core-clean', 'own-apis', 'exports'];
  assert.deepEqual(parseBaselineArgs([], valid), { mode: 'check' });
  assert.deepEqual(parseBaselineArgs(['--update'], valid), { mode: 'update' });
  assert.deepEqual(parseBaselineArgs(['--update', 'own-tables'], valid), { mode: 'update', check: 'own-tables' });
  assert.deepEqual(parseBaselineArgs(['--init', 'own-tables'], valid), { mode: 'init', check: 'own-tables' });
  for (const bad of [['--init'], ['--init', 'unknown'], ['--init', 'own-tables', '--update'], ['--update', 'extra'], ['--bad']])
    assert.throws(() => parseBaselineArgs(bad, valid), /--init|不认的参数/, bad.join(' '));
});

test('用户批准抬上限：主线还小于 to 时按 to 卡，超过 to 照报，主线已到 to 自动失效；原话空、重复、和迁移同一家都报错', () => {
  const main = (counts: Record<string, number>) => [{ ref: 'main', state: 'present' as const, baseline: { entries: [], counts } }];
  const raises: ApprovedRaise[] = [{ module: '前端-单据流转', to: 6, approved: '用户 2026-12-06：可以，抬到 6' }];
  const working = (n: number): Baseline => ({ entries: [], counts: { '前端-单据流转': n, 财务: 2 } });
  // 没登记：4 → 6 照报
  assert.deepEqual(trustedProblems('exports', working(6), main({ '前端-单据流转': 4, 财务: 2 })), [
    '出口个数比 main 里登记的大：前端-单据流转：4 → 6。只许变小',
  ]);
  // 登记了：到 6 不报，main、origin/main 各算（origin/main 上是 5 也一样）
  const both = [...main({ '前端-单据流转': 4, 财务: 2 }), { ref: 'origin/main', state: 'present' as const, baseline: { entries: [], counts: { '前端-单据流转': 5, 财务: 2 } } }];
  assert.deepEqual(trustedProblems('exports', working(6), both, [], raises), []);
  // 登记了 to=6，实际 7 照报；别的模块涨了也照报
  assert.deepEqual(compareCounts({ '前端-单据流转': 7, 财务: 2 }, { '前端-单据流转': 4, 财务: 2 }, [], raises).grown, ['前端-单据流转：6 → 7']);
  assert.deepEqual(compareCounts({ '前端-单据流转': 6, 财务: 3 }, { '前端-单据流转': 4, 财务: 2 }, [], raises).grown, ['财务：2 → 3']);
  // --update 的上限也按批准的算，不把 6 压回 4
  assert.deepEqual(migratedCeiling(main({ '前端-单据流转': 4, 财务: 2 }), [], raises), { '前端-单据流转': 6, 财务: 2 });
  // 主线已是 6：照主线卡，变小照常算变小（这时登记已过期，trustedProblems 报删掉，见下一条）
  assert.deepEqual(compareCounts({ '前端-单据流转': 6 }, { '前端-单据流转': 6 }, [], raises).grown, []);
  assert.deepEqual(compareCounts({ '前端-单据流转': 5 }, { '前端-单据流转': 6 }, [], raises).shrunk, ['前端-单据流转：6 → 5']);
  assert.deepEqual(compareCounts({ '前端-单据流转': 7 }, { '前端-单据流转': 7 }, [], [{ ...raises[0], to: 6 }]).shrunk, [], '主线已超过 to 时不往下压');
  // 登记本身不对
  const base4 = { '前端-单据流转': 4 };
  assert.throws(() => compareCounts(base4, base4, [], [{ ...raises[0], approved: ' ' }]), /approved 不能空/);
  assert.throws(() => compareCounts(base4, base4, [], [raises[0], { ...raises[0], to: 7 }]), /出现了不止一次/);
  assert.throws(() => compareCounts(base4, base4, [{ from: { '前端-单据流转': 4 }, to: { '前端-单据流转': 4 } }], raises), /也在出口迁移里/);
});

test('用户批准抬上限会过期：每条主线都已到 to 就报“已生效，删掉”，只有一条到了不报', () => {
  const at = (ref: string, n: number) => ({ ref, state: 'present' as const, baseline: { entries: [], counts: { '前端-单据流转': n } } });
  const raises: ApprovedRaise[] = [{ module: '前端-单据流转', to: 6, approved: '用户 2026-12-06：可以，抬到 6' }];
  const working: Baseline = { entries: [], counts: { '前端-单据流转': 6 } };
  assert.deepEqual(trustedProblems('exports', working, [at('main', 6), at('origin/main', 6)], [], raises), [
    '用户批准抬上限的 前端-单据流转 → 6 已生效（main、origin/main 都已是 6 以上）：从 approvedRaises 删掉',
  ]);
  assert.deepEqual(trustedProblems('exports', working, [at('main', 6), at('origin/main', 5)], [], raises), []);
  // 主线上没有的不算：只剩 main 且已到 6 也报
  assert.equal(trustedProblems('exports', working, [at('main', 7), { ref: 'origin/main', state: 'absent' }], [], raises).length, 1);
});
