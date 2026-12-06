// 共用层放什么（判定在 module-shared-sides.ts，规则见 docs/架构/插座.md“共用层放什么”）。
// - 拦什么：shared-one-side：各模块 shared/ 出口里只有服务端或只有前端用的名字（算上经共用层别的文件转用的）；
//   core-shared-owner：modules/core/shared/ 出口里基础以外只有一家业务模块在用的名字。都带基线，只许变少。
// - 为什么：共用层只放两端都要的插座和全站标准，一家的东西放回那一家，重写一个模块才不牵动别人。
// - 被拦了先想什么办法：只有一端用的放回那个模块的 server/ 或 web/；只有一家用的基础共用名字搬进那一家。
// - 例外登记在哪：确实是只有一家在用的全站标准登记在 module-shared-sides.ts 的 coreStandards 写理由（登记了却已不是
//   “只有一家在用”的报过期）；别的没有例外清单，现在就有的记在 module-baseline/shared-one-side.json、core-shared-owner.json。
import assert from 'node:assert/strict';
import { posix } from 'node:path';
import { test } from 'node:test';
import { baselineProblems, followupBaseline } from './module-baseline.js';
import { resolve } from './module-refs.js';
import { coreOwnerViolations, oneSideViolations, staleStandards, type SharedInput } from './module-shared-sides.js';
import { projectSocketInput } from './module-sockets.js';

const HOW = '改法见 docs/架构/插座.md“共用层放什么”。';

/** 虚构的小项目：路径用真有的文件（引用按真实项目解析），内容全是样例给的 */
function project(texts: Record<string, string>): SharedInput {
  return {
    files: Object.keys(texts),
    read: (f) => {
      assert.ok(f in texts, '样例里没给这个文件的内容：' + f);
      return texts[f];
    },
    resolve: (from, spec) => {
      const raw = posix.normalize(posix.join(posix.dirname(from), spec)).replace(/\.js$/, '');
      return [raw, raw + '.ts', raw + '.tsx', raw + '/index.ts'].find((c) => c in texts) ?? resolve(from, spec);
    },
  };
}

const SALES = 'modules/sales/shared/index.ts';
const salesShared = {
  [SALES]: [
    "import './pages.js';",
    "export { serverOnly, webOnly, both, selfUsed, usesSelf, testOnly, throughBoth, webThrough } from './domain.js';",
    "export { bothHelper } from './specification.js';",
    "export { webHelper } from './field-names.js';",
    "export { cycleA } from './order-view.js';",
  ].join('\n'),
  'modules/sales/shared/domain.ts': [
    'export const serverOnly = 1, webOnly = 2, both = 3, testOnly = 4, throughBoth = 5, webThrough = 6, loadedOnly = 7;',
    'export const selfUsed = 8;',
    'export const usesSelf = () => selfUsed;',
  ].join('\n'),
  'modules/sales/shared/specification.ts': "import { throughBoth } from './domain.js';\nexport const bothHelper = () => throughBoth;",
  'modules/sales/shared/field-names.ts': "import { webThrough } from './domain.js';\nexport const webHelper = () => webThrough;",
  // 只为加载时登记：出口被两端加载，它用的也算两端
  'modules/sales/shared/pages.ts': "import { loadedOnly } from './domain.js';\nregister(loadedOnly);",
  // 互相引用的两份：要停得下
  'modules/sales/shared/order-view.ts': "import { cycleB } from './order-views.js';\nexport const cycleA = () => cycleB;",
  'modules/sales/shared/order-views.ts': "import { cycleA } from './order-view.js';\nexport const cycleB = () => cycleA;",
  'modules/flow/server/sample.ts': "import { serverOnly, both, bothHelper, selfUsed, cycleA } from '../../sales/shared/index.js';",
  'modules/flow/web/Sample.tsx': "import { webOnly, both, bothHelper, usesSelf, webHelper } from '../../sales/shared/index.js';",
  'tests/business/sample.test.ts': "import { testOnly } from '../../modules/sales/shared/index.js';",
  'scripts/sample.ts': "import { testOnly, webOnly } from '../modules/sales/shared/index.js';",
};

test('shared-one-side：只有一端用的报，顺着共用层别的文件转用、同文件里用、只为加载的引用算那几端；测试脚本不算，有循环也停得下', () => {
  const found = oneSideViolations(project(salesShared));
  assert.deepEqual(
    found.map((v) => [v.module, v.file, v.what]),
    [
      ['共用-客户产品订单', SALES, '只有服务端用 cycleA'],
      ['共用-客户产品订单', SALES, '只有服务端用 serverOnly'],
      // selfUsed 只有服务端引，但同文件的 usesSelf 用它、usesSelf 前端在用，算两端
      ['共用-客户产品订单', SALES, '只有前端用 usesSelf'],
      ['共用-客户产品订单', SALES, '只有前端用 webHelper'],
      ['共用-客户产品订单', SALES, '只有前端用 webOnly'],
      ['共用-客户产品订单', SALES, '只有前端用 webThrough'],
    ],
  );
  assert.deepEqual(found.map((v) => v.line), [5, 2, 2, 4, 2, 2]);
});

test('shared-one-side：export … from 转手不算用，按名字落到的声明算', () => {
  const texts = {
    ...salesShared,
    'modules/flow/shared/index.ts': "export { webOnly as renamed } from '../../sales/shared/index.js';",
    'modules/flow/server/sample.ts': "import { renamed } from '../shared/index.js';",
    'modules/flow/web/Sample.tsx': "import { webOnly } from '../../sales/shared/index.js';",
  };
  const found = oneSideViolations(project(texts)).filter((v) => /webOnly|renamed/.test(v.what));
  assert.deepEqual(found, []);
});

const CORE = 'modules/core/shared/index.ts';
const coreShared = {
  [CORE]: "export { attachLimit, money, viaCore, coreOnly, withAssembly, standardOne } from './measures.js';\nexport { precise } from './precision.js';",
  'modules/core/shared/measures.ts': 'export const attachLimit = 1, money = 2, viaCore = 3, coreOnly = 4, withAssembly = 5, standardOne = 6;',
  'modules/core/shared/precision.ts': "import { viaCore } from './measures.js';\nexport const precise = () => viaCore;",
  'modules/assistant/server/sample.ts': "import { attachLimit } from '../../core/shared/index.js';",
  'modules/assistant/web/Sample.tsx': "import { attachLimit } from '../../core/shared/index.js';",
  'modules/sales/server/sample.ts': "import { money, precise, withAssembly } from '../../core/shared/index.js';",
  'modules/flow/web/Sample.tsx': "import { money } from '../../core/shared/index.js';",
  'modules/core/server/sample.ts': "import { coreOnly, attachLimit } from '../../core/shared/index.js';",
  'server/sample.ts': "import { withAssembly } from '../modules/core/shared/index.js';",
  'modules/finance/server/sample.ts': "import { standardOne } from '../../core/shared/index.js';",
};

test('core-shared-owner：基础以外只有一家在用的报（服务端、前端算一家，顺着基础共用层转用），基础、装配不算家；登记的全站标准不报', () => {
  const standards = [{ name: 'standardOne', why: '样例' }];
  const found = coreOwnerViolations(project(coreShared), standards);
  assert.deepEqual(
    found.map((v) => [v.module, v.file, v.what]),
    [
      ['助手', CORE, '基础以外只有 助手 在用 attachLimit'],
      ['客户产品订单', CORE, '基础以外只有 客户产品订单 在用 precise'],
      ['客户产品订单', CORE, '基础以外只有 客户产品订单 在用 viaCore'],
      ['客户产品订单', CORE, '基础以外只有 客户产品订单 在用 withAssembly'],
    ],
  );
  assert.deepEqual(staleStandards(project(coreShared), standards), []);
});

test('core-shared-owner：登记了却已不是只有一家在用、或出口里没了的全站标准报过期', () => {
  const standards = [
    { name: 'money', why: '样例' },
    { name: 'gone', why: '样例' },
    { name: 'standardOne', why: '样例' },
  ];
  assert.deepEqual(staleStandards(project(coreShared), standards), [
    'money：已经不是只有一家在用，从 coreStandards 删掉这条登记',
    'gone：' + CORE + ' 已经不导出它，从 coreStandards 删掉这条登记',
  ]);
});

/** 两条共用一份真实项目的取数（最贵的是解析全部模块源码） */
const real = projectSocketInput();

test('真实项目：共用层出口里只有一端用的名字和基线比只许变少', () => {
  assert.deepEqual(baselineProblems(followupBaseline.sharedOneSide, oneSideViolations(real)), [], HOW);
});

test('真实项目：基础共用层里只有一家在用的名字和基线比只许变少，登记的全站标准没过期', () => {
  const found = coreOwnerViolations(real);
  assert.deepEqual(baselineProblems(followupBaseline.coreSharedOwner, found), [], HOW);
  assert.deepEqual(staleStandards(real), []);
});
