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
  baselinePath,
  compareCounts,
  compareEntries,
  initProblems,
  mainCommits,
  nextBaseline,
  parseBaselineArgs,
  trustedAt,
  trustedProblems,
  type Baseline,
  type Violation,
} from './module-baseline.js';

const v = (file: string, what: string, line = 1): Violation => ({ module: '单据流转', file, line, what });
const base: Baseline = {
  entries: [v('server/flow/a.ts', '读 customers（客户产品订单）', 3), v('server/flow/a.ts', '读 customers（客户产品订单）', 9)],
  counts: { 单据流转: 5 },
};

test('和基线比：同一个键多出来的、新的键算新出现的，少了的算修好的；行号挪了不算', () => {
  const moved = [v('server/flow/a.ts', '读 customers（客户产品订单）', 30), v('server/flow/a.ts', '读 customers（客户产品订单）', 40)];
  assert.deepEqual(compareEntries(moved, base.entries), { fresh: [], gone: [] });
  const more = [...moved, v('server/flow/a.ts', '读 customers（客户产品订单）', 50), v('server/flow/b.ts', '读 orders（客户产品订单）')];
  assert.equal(compareEntries(more, base.entries).fresh.length, 2);
  assert.equal(compareEntries(moved.slice(1), base.entries).gone.length, 1);
  assert.deepEqual(compareCounts({ 单据流转: 6, 财务: 1 }, { 单据流转: 5 }).grown, ['单据流转：5 → 6', '财务：0 → 1']);
  assert.deepEqual(compareCounts({ 单据流转: 4 }, { 单据流转: 5 }).shrunk, ['单据流转：5 → 4']);
});

test('--update 只改小：新出现的不收、条数不涨、个数不涨，行号用现在的', () => {
  const now = [v('server/flow/a.ts', '读 customers（客户产品订单）', 7), v('server/flow/b.ts', '读 orders（客户产品订单）')];
  const next = nextBaseline('own-tables', base, 'update', now, { 单据流转: 9, 财务: 2 });
  assert.deepEqual(next.entries, [v('server/flow/a.ts', '读 customers（客户产品订单）', 7)]);
  assert.deepEqual(next.counts, { 单据流转: 5 });
  assert.deepEqual(nextBaseline('own-tables', base, 'update', [], { 单据流转: 3 }).counts, { 单据流转: 3 });
});

test('基线文件缺了 --update 报错、不按现在的重建；--init 只给还没有基线的检查', () => {
  const now = [v('server/flow/b.ts', '读 orders（客户产品订单）')];
  assert.throws(() => nextBaseline('own-tables', undefined, 'update', now), /不按现在的重建/);
  assert.throws(() => nextBaseline('own-tables', base, 'init', now), /只给第一次登记/);
  assert.deepEqual(nextBaseline('own-tables', undefined, 'init', now, { 单据流转: 1 }), { entries: now, counts: { 单据流转: 1 } });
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
  const widened: Baseline = { entries: [...base.entries, v('server/flow/b.ts', '读 orders（客户产品订单）')], counts: { 单据流转: 7 } };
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
  const widened: Baseline = { entries: [...base.entries, v('server/flow/b.ts', '读 orders（客户产品订单）')], counts: { 单据流转: 7 } };
  assert.equal(trustedProblems('own-tables', widened, trusted).length, 2);
});

test('基线命令行参数：缺检查名的 --init、未知参数、互斥或多余参数一律在写前报错', () => {
  const valid = ['own-tables', 'core-clean', 'own-apis', 'exports'];
  assert.deepEqual(parseBaselineArgs([], valid), { mode: 'check' });
  assert.deepEqual(parseBaselineArgs(['--update'], valid), { mode: 'update' });
  assert.deepEqual(parseBaselineArgs(['--init', 'own-tables'], valid), { mode: 'init', check: 'own-tables' });
  for (const bad of [['--init'], ['--init', 'unknown'], ['--init', 'own-tables', '--update'], ['--update', 'extra'], ['--bad']])
    assert.throws(() => parseBaselineArgs(bad, valid), /--init|不认的参数/, bad.join(' '));
});
