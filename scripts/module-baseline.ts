// 模块修复的基线（tests/checks/module-baseline.ts 写了怎么比、怎么改小）：四条带基线的模块检查各算一遍
// （读也只由主人、基础不放业务、页面只请求自己的地址按终态模块算；出口表按现状模块算）。
//   npm run modules:baseline                   按“检查 × 模块”打印现在的条数，和基线比，对不上就退出码 1
//   npm run modules:baseline -- --update       修好了以后把基线跟着改小（只改小、删掉没了的，不加新的、不改大；基线文件缺了报错）
//   npm run modules:baseline -- --init <检查>  第一次登记一条新检查时按现在的生成它的基线（文件已经有了、已经提交进 git 的都报错）
// 先把要写的全部算好、都没问题再一起写回，不会只写一半。只读源码、不加载 server/ 的代码，不碰数据文件。
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  baselinePath,
  baselineProblems,
  nextBaseline,
  readBaseline,
  writeBaseline,
  type Baseline,
  type Violation,
} from '../tests/checks/module-baseline.js';
import { coreCleanViolations } from '../tests/checks/module-core-clean.js';
import { exportCounts, exportFacts, projectInput, unusedExports } from '../tests/checks/module-exports.js';
import { scanOwnApis } from '../tests/checks/module-own-apis.js';
import { projectOwnTableViolations } from '../tests/checks/module-own-tables.js';

type Result = { check: string; entries: Violation[]; counts?: Record<string, number> };

function measure(): Result[] {
  const facts = exportFacts(projectInput());
  return [
    { check: 'own-tables', entries: projectOwnTableViolations() },
    { check: 'core-clean', entries: coreCleanViolations() },
    { check: 'own-apis', entries: scanOwnApis() },
    { check: 'exports', entries: unusedExports(facts), counts: exportCounts(facts) },
  ];
}

/** 每条检查按模块数条数，打成一张表 */
function summary(results: Result[]) {
  const lines = ['| 检查 | 模块 | 条数 |', '|---|---|---|'];
  for (const r of results) {
    const by = new Map<string, number>();
    for (const v of r.entries) by.set(v.module, (by.get(v.module) ?? 0) + 1);
    for (const [m, n] of [...by].sort((a, b) => b[1] - a[1])) lines.push(`| ${r.check} | ${m} | ${n} |`);
    lines.push(`| ${r.check} | 合计 | ${r.entries.length} |`);
  }
  return lines.join('\n');
}

/** 这份基线已经提交进 git（删了也不能当成第一次登记）；git 用不了时没法确认，直接报错 */
function committed(path: string) {
  try {
    execFileSync('git', ['rev-parse', '--verify', 'HEAD'], { stdio: 'ignore' });
  } catch {
    throw new Error('git 用不了，确认不了 ' + path + ' 是不是第一次登记：在项目的 git 工作区里跑 --init');
  }
  try {
    execFileSync('git', ['cat-file', '-e', 'HEAD:' + path], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** 要写的新基线，全部算好再返回；哪一份不许写就报错，一份都不写 */
function planned(results: Result[], init: string | undefined): [string, Baseline][] {
  const chosen = init === undefined ? results : results.filter((r) => r.check === init);
  if (init !== undefined && chosen.length !== 1) throw new Error('--init 后面写一条检查的名字：' + results.map((r) => r.check).join('、'));
  return chosen.map((r) => {
    const path = baselinePath(r.check);
    if (init !== undefined && committed(path))
      throw new Error(path + ' 已经提交进 git，不是第一次登记：用 git checkout HEAD -- ' + path + ' 找回，修好了用 --update 改小');
    const base = existsSync(path) ? readBaseline(r.check) : undefined;
    return [r.check, nextBaseline(r.check, base, init === undefined ? 'update' : 'init', r.entries, r.counts)];
  });
}

const results = measure();
console.log(summary(results));
const initAt = process.argv.indexOf('--init');
if (initAt >= 0 || process.argv.includes('--update')) {
  for (const [check, baseline] of planned(results, initAt >= 0 ? process.argv[initAt + 1] : undefined)) {
    writeBaseline(check, baseline);
    console.log((initAt >= 0 ? '按现在的生成：' : '已改小：') + baselinePath(check));
  }
} else {
  const problems = results.flatMap((r) => baselineProblems(r.check, r.entries, r.counts));
  for (const p of problems) console.log(p);
  if (problems.length) process.exitCode = 1;
  else console.log('和基线对得上。');
}
