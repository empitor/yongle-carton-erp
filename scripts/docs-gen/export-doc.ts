// 生成 docs/生成/出口表.md：每个模块的出口文件导出哪些名字、各被谁用，全部照 tests/checks/module-exports.ts 从代码里算。
// 只读源码，不加载 server/ 的代码。输出是确定的：模块照模块表的先后，出口文件和名字按字符编码排。
import type { Violation } from '../../tests/checks/module-baseline.js';
import {
  exportCounts,
  exportFacts,
  projectInput,
  unusedExports,
  type Exit,
  type ExportFacts,
} from '../../tests/checks/module-exports.js';
import { modules } from '../../tests/checks/module-map.js';
import { code, docHeader, table } from './markdown.js';

export const EXPORT_DOC = 'docs/生成/出口表.md';

const HEADER = docHeader(
  '出口表',
  '查一个模块对外导出哪些名字、各被谁用：收窄出口、搬东西、重写一个模块之前看',
  '出口名字从各出口文件算（`export *` 顺着展开），“被谁用”从 `modules/`、`server/`、`shared/`、`src/`、`scripts/`、根目录配置、`tests/` 里的引用算' +
    '（判定在 `tests/checks/module-exports.ts`）。改了引用就跑 `npm run docs:gen`；`tests/checks/docs-generated.test.ts` 核对这份是不是最新。',
);

const RULES = [
  '- 出口文件：各目录的 `index.ts` 和按需加载的入口（`pages.ts` 和 `tests/checks/module-map.ts` 的 `lazyEntries`）。模块和能用谁见 `docs/生成/模块表.md`。',
  '- 被谁用写模块名，测试、脚本（含根目录配置）单列。模块自己的文件经出口引自己的不算；只为加载的 `import \'…\'` 没有取名字。',
  '- 经 `export … from` 转手别的模块出口的名字，算转手的模块用了（`export *` 是对方全部名字，不带 `default`）；转出去的名字在转手方的出口里照样要有人用。',
  '- “没人用”和出口个数记在 `tests/checks/module-baseline/exports.json`，只许变少（`tests/checks/module-exports.test.ts`）。',
  '',
];

const unusedCount = (list: Violation[], module: string) => list.filter((v) => v.module === module).length;

function summary(facts: ExportFacts, names: string[]) {
  const counts = exportCounts(facts);
  const unused = unusedExports(facts);
  return table(
    ['模块', '出口个数', '没人用'],
    names.map((name) => [name, String(counts[name]), String(unusedCount(unused, name))]),
  );
}

function exitSection(exit: Exit) {
  return [
    `### ${code(exit.file)}`,
    '',
    ...table(
      ['名字', '被谁用'],
      exit.names.map((n) => [code(n.name), n.users.join('、') || '**没人用**']),
    ),
  ];
}

function unclearSection({ unclear }: ExportFacts) {
  const rows = unclear.map((u) => [code(`${u.file}:${u.line}`), code(u.target), code(u.code)]);
  return [
    '## 看不出用了哪些名字的引用',
    '',
    ...(rows.length
      ? ['这几处没有算进上面的“被谁用”。', '', ...table(['在哪', '引的出口', '写法'], rows)]
      : ['没有。', '']),
  ];
}

/** 出口表文档的全文 */
export function exportDoc() {
  const facts = exportFacts(projectInput());
  const names = modules.map((m) => m.name).filter((name) => facts.exits.some((e) => e.module === name));
  const lines = [
    ...HEADER,
    ...RULES,
    '## 各模块的出口个数',
    '',
    ...summary(facts, names),
    ...names.flatMap((name) => ['## ' + name, '', ...facts.exits.filter((e) => e.module === name).flatMap(exitSection)]),
    ...unclearSection(facts),
  ];
  return lines.join('\n').trimEnd() + '\n';
}
