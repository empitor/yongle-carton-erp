// 模块检查的基线（tests/checks/module-baseline.ts 写了怎么比、怎么改小）：每条带基线的模块检查各算一遍。
//   npm run modules:baseline                   按“检查 × 模块”打印现在的条数，和基线比，对不上就退出码 1
//   npm run modules:baseline -- --update [检查]  修好了以后把指定或全部基线改小（不加新的、不改大；基线文件缺了报错）
//   npm run modules:baseline -- --init <检查>  第一次登记一条新检查时按现在的生成它的基线（文件已经有了、主线上已经有了都报错）
// 三种都先和主线（main，有 origin/main 也算）上登记的那份比：工作区的基线不许比主线上的宽，防止连基线一起改大；
// 主线上读不出来时不当成“没有”。主线和更新前的工作区基线先按搬家表（tests/checks/module-baseline-moves.ts）把整个搬走的文件改记到新路径。
// 先把要写的全部算好、都没问题再一起写回，不会只写一半。只读源码、不加载 server/ 的代码。
import { existsSync } from 'node:fs';
import {
  applyBaselineWrites,
  baselinePath,
  baselineProblems,
  followupBaseline,
  mainCommits,
  parseBaselineArgs,
  readBaseline,
  trustedBaselines,
  trustedProblems,
  writeBaseline,
  type Baseline,
  type BaselineAction,
  type TrustedBaseline,
  type Violation,
} from '../tests/checks/module-baseline.js';
import { movedBaseline, movedTrusted, movesProblems } from '../tests/checks/module-baseline-moves.js';
import { coreCleanBaselines, projectCoreClean } from '../tests/checks/module-core-clean.js';
import { approvedRaises, exportCounts, exportFacts, exportMigrations, projectInput, unusedExports } from '../tests/checks/module-exports.js';
import { projectServerUseViolations, projectSharedEntryViolations } from '../tests/checks/module-final-references.js';
import { scanOwnApis } from '../tests/checks/module-own-apis.js';
import { projectOwnTableViolations } from '../tests/checks/module-own-tables.js';
import { coreOwnerViolations, oneSideViolations } from '../tests/checks/module-shared-sides.js';
import { projectSocketInput, socketUseViolations } from '../tests/checks/module-sockets.js';
import { projectTableNames } from '../tests/checks/module-table-names.js';
import { projectTestEntryViolations } from '../tests/checks/module-test-refs.js';

type Result = { check: string; entries: Violation[]; counts?: Record<string, number> };

async function measure(): Promise<Result[]> {
  const facts = exportFacts(projectInput());
  // 插座和共用层两组检查共用一份读过的源码
  const sources = projectSocketInput();
  return [
    { check: 'own-tables', entries: projectOwnTableViolations() },
    ...coreCleanBaselines(projectCoreClean().violations),
    { check: 'own-apis', entries: scanOwnApis() },
    { check: 'exports', entries: unusedExports(facts), counts: exportCounts(facts) },
    { check: followupBaseline.sharedEntries, entries: projectSharedEntryViolations() },
    { check: followupBaseline.serverUses, entries: projectServerUseViolations() },
    { check: followupBaseline.tableNames, entries: (await projectTableNames()).entries },
    { check: followupBaseline.testEntries, entries: projectTestEntryViolations() },
    { check: followupBaseline.sockets, entries: socketUseViolations(sources) },
    { check: followupBaseline.sharedOneSide, entries: oneSideViolations(sources) },
    { check: followupBaseline.coreSharedOwner, entries: coreOwnerViolations(sources) },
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

/** 哪条检查的出口个数按拆并迁移表、用户批准抬高的上限和主线比 */
const migrationsFor = (check: string) => (check === 'exports' ? exportMigrations : []);
const raisesFor = (check: string) => (check === 'exports' ? approvedRaises : []);

/** 要写的新基线，全部算好再落盘；哪一份不许写就报错，一份都不写 */
function runWrites(results: Result[], action: Exclude<BaselineAction, { mode: 'check' }>, trusted: Map<string, TrustedBaseline[]>): [string, Baseline][] {
  const chosen = action.check ? results.filter((r) => r.check === action.check) : results;
  return applyBaselineWrites(
    chosen.map((r) => ({
      check: r.check,
      base: existsSync(baselinePath(r.check)) ? movedBaseline(readBaseline(r.check)) : undefined,
      trusted: trusted.get(r.check) ?? [],
      entries: r.entries,
      counts: r.counts,
      migrations: migrationsFor(r.check),
      raises: raisesFor(r.check),
    })),
    action.mode,
    writeBaseline,
  );
}

const CHECK_NAMES = ['own-tables', 'core-clean', 'own-apis', 'exports', ...Object.values(followupBaseline)] as const;
const action = parseBaselineArgs(process.argv.slice(2), CHECK_NAMES);
const results = await measure();
console.log(summary(results));
const read = trustedBaselines(mainCommits(), results.map((r) => baselinePath(r.check)));
const trusted = new Map(results.map((r, i) => [r.check, read[i].map((t) => movedTrusted(t))]));
if (action.mode !== 'check') {
  for (const [check] of runWrites(results, action, trusted)) {
    console.log((action.mode === 'init' ? '按现在的生成：' : '已改小：') + baselinePath(check));
  }
} else {
  const problems = [...movesProblems(), ...results.flatMap((r) => {
    const working = readBaseline(r.check);
    const t = trusted.get(r.check) ?? [];
    const migrations = migrationsFor(r.check);
    return [
      ...baselineProblems(r.check, r.entries, r.counts),
      ...trustedProblems(r.check, working, t, migrations, raisesFor(r.check)),
    ];
  })];
  for (const p of problems) console.log(p);
  if (problems.length) process.exitCode = 1;
  else console.log('和基线对得上，也没比主线上登记的宽。');
}
