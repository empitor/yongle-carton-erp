// 生成 docs/生成/模块表.md：模块、目录、能用谁、分层、说明、守规则的检查照 tests/checks/module-map.ts 写，
// 服务端模块之间的依赖图按 allow 去掉能顺着走到的边画出来；“模块登记口子”由 tests/checks/module-registries.ts 清单与代码扫描生成；
// “终态”一节照 module-map.ts 的 finalModules 写。
import { existsSync, readdirSync } from 'node:fs';
import { canUse, finalModules, lazyEntries, moduleChecks, modules, type ModuleRule } from '../../tests/checks/module-map.js';
import { projectRegistryScan } from '../../tests/checks/module-registries.js';
import { isServerPath, isSharedPath, isWebPath } from '../../tests/checks/module-refs.js';
import { projectWebSlots, type SlotTiming } from '../../tests/checks/module-web-slots.js';
import { code, docHeader, table } from './markdown.js';

export const MODULE_DOC = 'docs/生成/模块表.md';

const HEADER = docHeader(
  '模块表',
  '加文件、目录、跨模块引用时，查每个模块管什么、目录在哪、能用哪些模块、模块里怎么分层、下层登记口子，以及守模块规则的检查；做模块修复时查终态',
  '来自 `tests/checks/module-map.ts`（模块的 `what`、`layerNote`，终态的 `tableNote`、`pages`、`change` 和 `moduleChecks` 是写给这份的说明），' +
    '模块登记口子由代码扫描生成（清单在 `tests/checks/module-registries.ts`）。' +
    '改了这两份就跑 `npm run docs:gen`；`tests/checks/docs-generated.test.ts` 核对这份是不是最新。五条规则和怎么用这张表，相关的见 `docs/架构/模块规则.md`。',
);

/** allow 里的通配写法换成人话 */
const allowText = (allow: string[]) =>
  allow.length
    ? allow.map((name) => (name === '*' ? '全部' : name === '*共用' ? '全部共用' : name === '前端-*' ? '全部前端' : name)).join('、')
    : '不用别的模块';

const pathsText = (rule: ModuleRule) => rule.paths.map(code).join('、');
/** 按第一个目录分节：server/ 和各模块的 server/、schema/ 归服务端，shared/ 和各模块的 shared/ 归共用，src/ 和各模块的 web/ 归前端 */
const side = (rule: ModuleRule) => {
  const first = rule.paths[0];
  return isServerPath(first) ? 'server' : isSharedPath(first) ? 'shared' : isWebPath(first) ? 'web' : null;
};

function moduleTable(rules: ModuleRule[]) {
  return table(
    ['模块', '目录', '管什么', '能用'],
    rules.map((rule) => [rule.name, pathsText(rule), rule.what, allowText(rule.allow)]),
  );
}

/** 一组模块之间的依赖图：只画直接一层（a 能用 c、又能经 b 走到 c 的，不画 a → c） */
function graph(rules: ModuleRule[]) {
  const id = (rule: ModuleRule) => 'm' + rules.indexOf(rule);
  const uses = (from: ModuleRule) => rules.filter((to) => to !== from && canUse(from, to));
  const reach = new Map<ModuleRule, Set<ModuleRule>>();
  const reachable = (from: ModuleRule): Set<ModuleRule> => {
    const known = reach.get(from);
    if (known) return known;
    const found = new Set<ModuleRule>();
    reach.set(from, found);
    for (const to of uses(from)) for (const next of [to, ...reachable(to)]) found.add(next);
    return found;
  };
  const lines = ['```mermaid', 'flowchart BT'];
  for (const rule of rules) lines.push(`  ${id(rule)}[${rule.name}]`);
  for (const from of rules)
    for (const to of uses(from))
      if (!uses(from).some((via) => via !== to && reachable(via).has(to))) lines.push(`  ${id(from)} --> ${id(to)}`);
  lines.push('```', '', '箭头读作“用”，只画直接一层，顺着能走到的都能用。', '');
  return lines;
}

/** 分了层的模块：从下往上的层和目录，加说明 */
function layerTable() {
  const layered = modules.filter((rule) => rule.layers?.length);
  const missing = layered.filter((rule) => !rule.layerNote).map((rule) => rule.name);
  if (missing.length) throw new Error(`分了层的模块要在 tests/checks/module-map.ts 写 layerNote：${missing.join('、')}`);
  return table(
    ['模块', '从下往上', '说明'],
    layered.map((rule) => [
      rule.name,
      (rule.layers ?? []).map((layer) => `${layer.name}（${layer.paths.map(code).join('、')}）`).join(' ← '),
      rule.layerNote ?? '',
    ]),
  );
}

/** 终态的“用谁”：不用别的模块写 —，装配的 * 是全部 */
const slotTimingNames: Record<SlotTiming, string> = { start: '页面启动', signedIn: '登录后', android: '安卓 App 启动' };
const usesText =(uses: string[]) => (uses.length ? uses.map((name) => (name === '*' ? '全部' : name)).join('、') : '—');

/** 按终态检查使用的模块归属和依赖登记 */
function finalTable() {
  return [
    '这张表合并登记同一模块的服务端、共用、前端和数据库结构，供按终态查的检查使用。',
    '从下往上排，上层只用下层；每个模块都用基础，“用谁”里不写，只写直接用的。“现在的目录”是现在哪些目录、文件归它。',
    '',
    ...table(
      ['层', '模块', '管的表', '页面和地址', '用谁', '和现在比', '现在的目录'],
      finalModules.map((m) => [
        String(m.layer),
        m.name,
        m.tableNote,
        m.pages,
        usesText(m.uses),
        m.change,
        m.paths.map(code).join('、'),
      ]),
    ),
  ];
}

/** 守模块规则的检查：登记的文件要在，tests/checks/ 下 module- 开头的检查都要登记 */
function checkTable() {
  const listed = new Set(moduleChecks.map((check) => check.file));
  const gone = moduleChecks.filter((check) => !existsSync(check.file)).map((check) => check.file);
  const unlisted = readdirSync('tests/checks')
    .filter((name) => /^module-.*\.test\.ts$/.test(name))
    .map((name) => 'tests/checks/' + name)
    .filter((file) => !listed.has(file));
  if (gone.length || unlisted.length)
    throw new Error(
      `tests/checks/module-map.ts 的 moduleChecks 要和检查文件对上：文件不在了 ${gone.join('、') || '无'}，没登记 ${unlisted.join('、') || '无'}`,
    );
  return table(
    ['检查', '拦什么'],
    moduleChecks.map((check) => [code(check.file), check.blocks]),
  );
}

/** 下层模块对外暴露的登记口子与调用方（调用方由代码扫描自动算出；扫描有异常时拒绝生成） */
function registryTable() {
  const scan = projectRegistryScan();
  const problems: string[] = [];
  if (scan.unlisted.length)
    problems.push(`未登记进清单：${scan.unlisted.map((u) => `${u.owner} ${u.symbol}（${u.file}:${u.line}）`).join('、')}`);
  if (scan.missing.length)
    problems.push(`清单口子已不存在：${scan.missing.map((m) => `${m.owner} ${m.symbol}（${m.file}）`).join('、')}`);
  if (scan.duplicateEntries.length)
    problems.push(`清单重复条目：${scan.duplicateEntries.map((d) => `${d.owner} ${d.symbol}`).join('、')}`);
  if (scan.wrongFiles.length)
    problems.push(
      `清单定义文件路径不符：${scan.wrongFiles.map((w) => `${w.entry.owner} ${w.entry.symbol}（清单 ${w.entry.file}，实际 ${w.actualFile}）`).join('、')}`,
    );
  if (scan.unclear.length)
    problems.push(`无法静态判定的导出：${scan.unclear.map((u) => `${u.file}:${u.line} ${u.symbol}（${u.reason}）`).join('、')}`);
  if (scan.staleNotRegistry.length)
    problems.push(`过期的 notRegistry 例外：${scan.staleNotRegistry.map((s) => `${s.file} ${s.symbol}`).join('、')}`);
  if (problems.length)
    throw new Error(`tests/checks/module-registries.ts 扫描未通过，不能生成模块登记口子表：${problems.join('；')}`);
  return table(
    ['所在模块', '登记口子', '登记什么', '谁往里登记', '没登记时'],
    scan.items.map((item) => [
      item.owner,
      `${code(item.symbol)}（${code(item.file)}）`,
      item.what,
      item.callers.length ? item.callers.join('、') : '—',
      item.whenMissing,
    ]),
  );
}

/** 模块表文档的全文 */
export function moduleDoc() {
  const server = modules.filter((rule) => side(rule) === 'server');
  const front = modules.filter((rule) => side(rule) === 'web');
  const lines = [
    ...HEADER,
    '## 服务端',
    '',
    ...moduleTable(server),
    ...graph(server),
    '## 共用',
    '',
    ...moduleTable(modules.filter((rule) => side(rule) === 'shared')),
    '## 前端',
    '',
    '前端模块之间的用法和服务端不同，见下图（只画前端模块）。',
    '',
    ...moduleTable(front),
    ...graph(front),
    '## 模块里的分层',
    '',
    ...layerTable(),
    '## 按需加载的入口',
    '',
    '各模块的 `pages.ts` 之外另立的按需加载入口：',
    '',
    ...table(['入口', '为什么'], lazyEntries.map((entry) => [code(entry.file), entry.why])),
    '## 模块登记口子',
    '',
    '下层模块对外暴露的登记口子（调用方由 `tests/checks/module-registries.ts` 扫描代码自动生成）：',
    '',
    ...registryTable(),
    '### 前端插槽',
    '',
    '插槽取自 `modules/core/web/slots.tsx`；页面启动时 `src/app-start.ts` 装登录页就要的，登录后外壳按 `src/slots.ts` 补齐其余，两处都由类型检查核对。',
    '',
    ...table(['插槽', '装配时机'], projectWebSlots().map(({ name, when }) => [code(name), slotTimingNames[when]])),
    '## 终态',
    '',
    ...finalTable(),
    '## 守模块规则的检查',
    '',
    ...checkTable(),
  ];
  return lines.join('\n').trimEnd() + '\n';
}
