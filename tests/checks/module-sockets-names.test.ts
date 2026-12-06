// 前端插座值起名看得出给谁用、插槽形状文件放对位置（module-sockets 第 12 条，判定在 module-sockets-shape.ts 的 webNameViolations、
// slotFileViolations；规则见 docs/架构/插座.md“插座：模块之间只经插座沟通”“起名”）。拦什么、为什么、怎么改见 module-sockets.test.ts 开头。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { project, whats } from './module-sockets-fixture.js';
import { projectSocketInput, socketRuleViolations } from './module-sockets.js';

/** 单据流转前端：exits 是 出口文件 → 插座值名，每个值配一个插座文件；服务端有 flowForApp、flowForImport */
function webFlow(exits: Record<string, string[]>, extra: Record<string, string> = {}) {
  const kebab = (name: string) => name.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
  const upper = (name: string) => name[0].toUpperCase() + name.slice(1);
  const texts: Record<string, string> = { ...extra };
  const all = { 'modules/flow/server/index.ts': ['flowForApp', 'flowForImport'], ...exits };
  for (const [exit, names] of Object.entries(all)) {
    const side = exit.split('/')[2];
    for (const n of names) texts['modules/flow/' + side + '/sockets/' + kebab(n) + '.ts'] = 'export type ' + upper(n) + ' = { a: () => void };';
    texts[exit] = names.map((n) => 'import type { ' + upper(n) + " } from './sockets/" + kebab(n) + ".js';").join('\n') + '\n' +
      names.map((n) => 'export const ' + n + ': ' + upper(n) + ' = build();').join('\n');
  }
  return socketRuleViolations(project(texts));
}

test('第 12 条：前端插座值换个说法起名（不带 For、For 前插别的词、出口用错写法）以前查不出，现在报；照规矩起名的放过', () => {
  const good = webFlow({
    'modules/flow/web/index.ts': ['flowWebForApp', 'flowForOverview', 'flowParts', 'flowCatalogReads', 'flow'],
    'modules/flow/web/pages.ts': ['flowPagesForApp', 'flowPages', 'flowRelatedPagesForApp'],
  });
  assert.deepEqual(good.webNames, []);
  const bad = webFlow({
    // For 后面的使用方不是模块（Orders）也报：只许模块目录名的驼峰写法或 App
    'modules/flow/web/index.ts': ['flowApi', 'flowDocuments', 'flowEditorForImport', 'flowPagesForAdmin', 'flowSlots', 'flowWebForOrders'],
    'modules/flow/web/pages.ts': ['flowEditorForImport2', 'flowWebForOverview', 'flowPagesForOrders'],
  });
  // 别的几条（起名对文件、各层同名、标层的词）都查不出这些
  assert.deepEqual([...bad.naming, ...bad.sameName], []);
  assert.deepEqual(bad.webNames.map((v) => v.file.slice('modules/flow/web/sockets/'.length) + ' ' + /插座值 (\w+)/.exec(v.what)?.[1]), [
    'flow-api.ts flowApi', 'flow-documents.ts flowDocuments', 'flow-editor-for-import.ts flowEditorForImport',
    'flow-editor-for-import2.ts flowEditorForImport2', 'flow-pages-for-admin.ts flowPagesForAdmin', 'flow-pages-for-orders.ts flowPagesForOrders',
    'flow-slots.ts flowSlots', 'flow-web-for-orders.ts flowWebForOrders', 'flow-web-for-overview.ts flowWebForOverview',
  ]);
  assert.match(bad.webNames[0].what, /^前端插座值 flowApi 起名看不出给谁用：每家使用方一个，叫 flowWebFor<使用方>/);
  assert.match(bad.webNames[3].what, /^按需加载入口 modules\/flow\/web\/pages\.ts 的插座值 flowEditorForImport2 起名看不出给谁用：叫 flowPagesFor<使用方>/);
});

test('第 12 条认得的才放行：前端出口转出的不是插座值（函数、没标注插座类型的常量、类型）都报', () => {
  const found = socketRuleViolations(project({
    'modules/flow/web/sockets/flow-web-for-app.ts': 'export type FlowWebForApp = { a: () => void };',
    'modules/flow/web/api.ts': 'export function flowApi() {}\nexport type FlowRow = { id: number };\nexport const loose = { a: () => {} };',
    'modules/flow/web/index.ts': [
      "import type { FlowWebForApp } from './sockets/flow-web-for-app';",
      'export const flowWebForApp: FlowWebForApp = build();',
      "export { flowApi, loose, type FlowRow } from './api';",
    ].join('\n'),
  }), ['webNames']);
  assert.deepEqual(found.webNames.map((v) => v.file + ':' + v.line + ' ' + /转出的 (\w+) 认不出/.exec(v.what)?.[1]), [
    'modules/flow/web/index.ts:3 flowApi', 'modules/flow/web/index.ts:3 FlowRow', 'modules/flow/web/index.ts:3 loose',
  ]);
});
test('第 12 条：插槽形状文件 <模块>-slots.ts 只在本模块 web/sockets/ 下（纯形状文件，没有插座值的照放过）', () => {
  const shape = 'export type FlowSlots = { a?: () => void };';
  const found = webFlow({}, {
    'modules/flow/web/sockets/flow-slots.ts': shape,
    'modules/flow/web/sockets/shared-documents.ts': shape,
    'modules/flow/web/sockets/sales-slots.ts': shape,
    'modules/flow/server/sockets/flow-slots.ts': shape,
  });
  assert.deepEqual([...found.files, ...found.naming, ...found.single], []);
  assert.deepEqual(found.webNames.map((v) => v.file + ' ' + whats([v])[0]), [
    'modules/flow/server/sockets/flow-slots.ts 插槽形状文件要叫 modules/flow/web/sockets/flow-slots.ts：插槽是前端的，' +
      '要插槽的模块在自己的 web/sockets/<模块>-slots.ts 写要的形状（纯形状文件，没有插座值）',
    'modules/flow/web/sockets/sales-slots.ts 插槽形状文件要叫 modules/flow/web/sockets/flow-slots.ts：插槽是前端的，' +
      '要插槽的模块在自己的 web/sockets/<模块>-slots.ts 写要的形状（纯形状文件，没有插座值）',
  ]);
});


const shown = (list: { file: string; line: number; what: string }[]) => list.map((v) => v.file + ':' + v.line + ' ' + v.what);

test('真实项目：第 12 条（前端插座值起名、插槽形状文件的位置）一条都没有', () => {
  assert.deepEqual(shown(socketRuleViolations(projectSocketInput(), ['webNames']).webNames), []);
});
