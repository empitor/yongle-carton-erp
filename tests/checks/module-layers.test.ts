// 分层引用检查：分了层的模块内部只往同层或下层用，经自己的出口引用时追到实际定义；跨模块按终态的层只往下用。
// 终态共用层只能经出口，服务端引用按 uses 登记。存量在基线里，只许减少。
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { baselineProblems, followupBaseline } from './module-baseline.js';
import {
  projectServerUseViolations, projectSharedEntryViolations, serverUseViolations, sharedEntryViolations,
} from './module-final-references.js';
import { covers, finalModuleOf, isEntry, layerOf, moduleOf, modules, type Rule } from './module-map.js';
import { all, exportSources, isCode, isSharedPath, isWebPath, refsOf, type Ref } from './module-refs.js';

/** server、shared、web 分开登记，跨终态模块时仍按同一套层号走。 */
function finalReferenceProblems(file: string, refs: Ref[] = refsOf(file)) {
  const from = finalModuleOf(file);
  if (!from || from.uses.includes('*')) return [];
  return refs.flatMap(({ target, line }) => {
    if (!target || !isCode(target)) return [];
    const to = finalModuleOf(target);
    if (!to || to === from) return [];
    const path = `${file}:${line}（${from.name}）→ ${target}（${to.name}）`;
    if (to.layer >= from.layer) return [path + '：跨终态模块只能往下用，上层的实现由调用方传入或登记'];
    if (isWebPath(file) && isSharedPath(target) && to.layer !== 0 && !from.uses.includes(to.name))
      return [path + '：前端只能用本模块允许使用的共用代码，跨模块取数走服务接口'];
    return [];
  });
}

const layerLabel = (rule: Rule, i: number) => rule.name + '·' + (rule.layers?.[i]?.name ?? '');
const entrySources = new Map<string, ReadonlyMap<string, string>>();
/** 经入口引的名字落在哪些来源文件；没写名字（import * as、import(…)、只引副作用）或有名字在入口里查不到来源的，返回 null（看不出用了哪一层） */
const sourcesVia = (r: Ref & { target: string }) => {
  const sources = entrySources.get(r.target) ?? exportSources(r.target);
  entrySources.set(r.target, sources);
  const found = (r.names ?? []).map((n) => sources.get(n));
  if (!found.length || found.some((s) => s === undefined)) return null;
  return [...new Set(found.flatMap((s) => s ?? []))];
};

/**
 * 分层的越层引用（模块表的 layers）：同一模块里，被引的文件所在的层不能比引用方高（同层、下层可以）。
 * 跨模块的方向由模块表的 allow（module-boundaries）和终态的层（finalReferenceProblems）管，不在这里。
 * 引的是本模块不在任何一层的入口，按引进来的名字的来源文件算；
 * 看不出名字的（import * as、import(…)）按违规报。返回 from → to（to 是被引的来源文件）和给人看的说明。
 */
function layerBreaches(f: string, refs: Ref[] = refsOf(f)) {
  const from = moduleOf(f);
  const limit = from?.layers ? layerOf(f, from) : undefined;
  if (!from || limit === undefined) return [];
  const out: { from: string; to: string; text: string }[] = [];
  for (const r of refs) {
    if (!r.target || moduleOf(r.target) !== from) continue;
    const viaEntry = isEntry(r.target) && layerOf(r.target, from) === undefined;
    const sources = viaEntry ? sourcesVia({ ...r, target: r.target }) : [r.target];
    if (!sources) {
      out.push({
        from: f,
        to: r.target,
        text: f + ':' + r.line + ' → ' + r.target + '：看不出用了' + from.name + '哪一层的东西，改成 import { 名字 } from 的写法（名字要是入口里 export { … } from 列出的）',
      });
      continue;
    }
    for (const s of sources) {
      const l = layerOf(s, from);
      if (l === undefined || l <= limit) continue;
      out.push({
        from: f,
        to: s,
        text: f + ':' + r.line + '（' + layerLabel(from, limit) + '）→ ' + s + '（' + layerLabel(from, l) + '）：只能用同层或下层的，把被引的东西挪到下层，或把引用方挪到上层',
      });
    }
  }
  return out;
}

/** 分了层的模块里没登记进任何一层的文件（入口 index.ts、pages.ts 除外），层表里写了却不存在或不在模块路径里的路径 */
function layerGaps(rule: Rule, files: string[], exists: (p: string) => boolean = existsSync) {
  const paths = rule.layers?.flatMap((l) => l.paths) ?? [];
  if (!paths.length) return [];
  const inRule = (f: string) => rule.paths.some((p) => covers(p, f));
  return [
    ...files
      .filter((f) => inRule(f) && !isEntry(f) && layerOf(f, rule) === undefined)
      .map((f) => f + '：没登记进' + rule.name + '的任何一层，在 tests/checks/module-map.ts 这个模块的 layers 里加上'),
    ...paths.filter((p) => !exists(p)).map((p) => p + '：登记在' + rule.name + '的层里，但已经不存在，从 layers 里删掉'),
    ...paths.filter((p) => !inRule(p)).map((p) => p + '：登记在' + rule.name + '的层里，但不在这个模块的路径里，从 layers 里删掉或改成这个模块里的路径'),
  ];
}

test('分了层的模块内部只往下用', () => {
  const layered = all.filter((file) => moduleOf(file)?.layers);
  assert.deepEqual(layered.flatMap((f) => layerBreaches(f).map((b) => b.text)), []);
});

test('实际引用也只往终态的下层走，前端用共用代码按本模块的依赖表', () => {
  assert.deepEqual(all.flatMap((f) => finalReferenceProblems(f)), []);
});

test('共用层跨终态模块只走共用出口，绕过出口的存量只许减少', () => {
  assert.deepEqual(baselineProblems(followupBaseline.sharedEntries, projectSharedEntryViolations()), []);
});

test('服务端按终态 uses 引用其他模块，未登记的存量只许减少', () => {
  assert.deepEqual(baselineProblems(followupBaseline.serverUses, projectServerUseViolations()), []);
});

test('回归：共用层识别层表内的其他模块，装配的静态引用也要走出口', () => {
  const check = (file: string, spec: string) => sharedEntryViolations(file, refsOf(file, `import type { T } from '${spec}';`));
  const flow = 'modules/flow/shared/sample.ts';
  assert.equal(check(flow, '../../operations/shared/operations.js').length, 1);
  assert.equal(check('shared/business-pages/index.ts', '../../modules/operations/shared/page-routes.js').length, 1);
  assert.deepEqual(check(flow, '../../operations/shared/index.js'), []);
  assert.deepEqual(check(flow, './flow-document.js'), []);
});

test('回归：服务端引用基础、自身和已登记的模块允许，未登记的下层也拦', () => {
  const finance = 'modules/finance/server/sample.ts';
  const check = (spec: string) => serverUseViolations(finance, refsOf(finance, `import '${spec}';`));
  assert.equal(check('../../operations/shared/index.js').length, 1);
  assert.deepEqual(check('../../finance-facts/server/index.js'), []);
  assert.deepEqual(check('../../core/shared/index.js'), []);
  assert.deepEqual(check('../shared/index.js'), []);
});

test('回归：实际引用拦往上层和装配层，也拦前端使用未登记的共用模块', () => {
  const problems = (file: string, spec: string) => finalReferenceProblems(file, refsOf(file, `import '${spec}';`));
  const admin = 'modules/admin/web/sample.tsx';
  assert.match(problems('modules/sales/web/sample.tsx', '../../operations/shared/index.js').join(), /只能往下用/);
  assert.match(problems('modules/overview/shared/sample.ts', '../../../shared/business-management/index.js').join(), /只能往下用/);
  assert.match(problems(admin, '../../overview/shared/index.js').join(), /允许使用的共用代码/);
  assert.deepEqual(problems(admin, '../../operations/shared/index.js'), []);
});

test('回归：业务主线各家共用代码按终态的层只往下用（删除归档 ← 客户产品订单 ← 采购库存 ← 单据流转 ← 业务总览）', () => {
  const problems = (file: string, text: string) => finalReferenceProblems(file, refsOf(file, text));
  const blocked: [file: string, text: string][] = [
    ['modules/operations/shared/sample.ts', "import { noteText } from '../../flow/shared/physical-flow.js';"],
    ['modules/operations/shared/operations.ts', "import type { FlowDocument } from '../../flow/shared/index.js';"],
    ['modules/operations/server/sample.ts', "import { flowInput } from '../../flow/shared/index.js';"],
    ['modules/operations/web/sample.tsx', "import { flowInput } from '../../flow/shared/index.js';"],
    ['modules/operations/server/sample.ts', "import * as business from '../../flow/shared/index.js';"],
    ['modules/operations/server/sample.ts', "export const load = () => import('../../flow/shared/index.js');"],
    ['modules/operations/server/sample.ts', "export * from '../../flow/shared/index.js';"],
    ['modules/operations/server/sample.ts', "export { flowInput } from '../../flow/shared/index.js';"],
    ['modules/sales/shared/sample.ts', "import type { RecordEntity } from '../../operations/shared/index.js';"],
    ['modules/lifecycle/shared/sample.ts', "import type { T } from '../../sales/shared/index.js';"],
    ['modules/flow/shared/sample.ts', "import type { T } from '../../overview/shared/index.js';"],
  ];
  for (const [f, text] of blocked) assert.match(problems(f, text).join(), /只能往下用/, f + ' 应拦住：' + text);
  const allowed: [file: string, text: string][] = [
    ['modules/flow/shared/sample.ts', "import type { RecordEntity } from '../../operations/shared/index.js';"],
    ['modules/flow/server/sample.ts', "import { operationsForFlow, sumMoney } from '../../operations/shared/index.js';"],
    ['modules/overview/shared/sample.ts', "import type { T } from '../../flow/shared/index.js';"],
    ['modules/sales/shared/sample.ts', "import type { T } from '../../lifecycle/shared/index.js';"],
  ];
  for (const [f, text] of allowed) assert.deepEqual(problems(f, text), [], f + ' 不该拦：' + text);
});

test('分了层的模块每个文件都登记进了某一层，层表里写的路径都还在', () => {
  assert.deepEqual(modules.flatMap((m) => layerGaps(m, all)), []);
});

test('回归：分层检查拦住往上引、没登记进层的文件，同层、下层、入口不误报', () => {
  const blocked: [file: string, text: string, to: string][] = [
    ['modules/operations/server/ledger/sample.ts', "import { OperationsService } from '../service.js';", 'modules/operations/server/service.ts'],
    ['modules/operations/server/stock/sample.ts', "import type { PurchaseSave } from '../purchases/purchase-save.js';", 'modules/operations/server/purchases/purchase-save.ts'],
    // 模块自己的文件经自己的入口引，也按名字的来源文件算层
    ['modules/operations/server/ledger/sample.ts', "import { OperationsService } from '../index.js';", 'modules/operations/server/service.ts'],
    ['modules/operations/server/ledger/sample.ts', "export { OperationsService } from '../index.js';", 'modules/operations/server/service.ts'],
    // 看不出用了哪一层的：不写名字、动态加载、名字在入口里查不到
    ['modules/operations/server/ledger/sample.ts', "import * as operations from '../index.js';", 'modules/operations/server/index.ts'],
    ['modules/operations/server/ledger/sample.ts', "export const load = () => import('../index.js');", 'modules/operations/server/index.ts'],
    ['modules/operations/server/ledger/sample.ts', "import { noSuchName } from '../index.js';", 'modules/operations/server/index.ts'],
    // 能查到（单独引不拦）和查不到的名字混在一起，照样按看不出拦
    ['modules/flow/server/correction/sample.ts', "import { FlowService, noSuchName } from '../index.js';", 'modules/flow/server/index.ts'],
    ['modules/operations/server/ledger/sample.ts', "export * from '../index.js';", 'modules/operations/server/index.ts'],
  ];
  for (const [f, text, to] of blocked)
    assert.deepEqual(layerBreaches(f, refsOf(f, text)).map((b) => b.to), [to], f + ' 应拦住：' + text);
  const allowed: [file: string, text: string][] = [
    ['modules/operations/server/purchases/sample.ts', "import { stockLedger } from '../ledger/ledger.js';\nimport { StockItems } from '../stock/stock-items.js';"],
    ['modules/operations/server/stock/sample.ts', "import { OrderBatches } from '../batches/batches.js';"],
    ['modules/flow/server/correction/sample.ts', "import { FlowService } from '../index.js';"],
    // 跨模块不归这条管（由 allow 和终态的层管）
    ['modules/flow/server/sample.ts', "import * as operations from '../../operations/server/index.js';"],
  ];
  for (const [f, text] of allowed) assert.deepEqual(layerBreaches(f, refsOf(f, text)), [], f + ' 不该拦：' + text);
  const sample: Rule = { name: '样例', paths: ['modules/flow/web/'], allow: [], layers: [{ name: '下', paths: ['modules/flow/web/a/', 'src/no-such/'] }] };
  assert.deepEqual(
    layerGaps(sample, ['modules/flow/web/a/x.ts', 'modules/flow/web/b/y.ts', 'modules/flow/web/index.ts', 'modules/sales/web/z.ts'], (p) => p !== 'src/no-such/').map(
      (x) => x.split('：')[0],
    ),
    ['modules/flow/web/b/y.ts', 'src/no-such/', 'src/no-such/'],
  );
});
