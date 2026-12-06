// 共用层放什么（判定在 module-shared-sides.ts，规则见 docs/架构/插座.md“共用层放什么”）。
// - 拦什么：shared-one-side：各模块 shared/ 里只有服务端或只有前端用的名字（算上经共用层别的文件转用的，出口里外都算），
//   没有导出名字、只有一端引的共用层文件；
//   core-shared-owner：基础三个出口（modules/core/{shared,server,web}/index.ts）里基础以外只有一家业务模块在用的名字，几家在用的
//   合成件（export * as 合成的、成员都是别的声明或函数的对象常量）里只有一家在用的成员。都带基线，只许变少（core-shared-owner 清零了，不许再有）。
// - 为什么：共用层只放两端都要的插座和全站标准，一家的东西放回那一家，重写一个模块才不牵动别人。
// - 被拦了先想什么办法：只有一端用的放回那个模块的 server/ 或 web/；只有一家用的基础名字、合成件成员搬进那一家（服务端到 server/、
//   前端到 web/，两端都用才进 shared/）。
// - 例外登记在哪：确实是只有一家在用的全站标准登记在 module-shared-sides.ts 的 coreStandards 写理由（登记了却已不是
//   “只有一家在用”的报过期）；插座类型要 typeof 的只有一端用的值登记在 socketContracts（不合条件的报过期）；别的没有例外清单，现在就有的记在 module-baseline/shared-one-side.json、core-shared-owner.json。
import assert from 'node:assert/strict';
import { posix } from 'node:path';
import { test } from 'node:test';
import { baselineProblems, followupBaseline } from './module-baseline.js';
import { resolve } from './module-refs.js';
import { coreOwnerViolations, oneSideViolations, staleContracts, staleStandards, type SharedInput } from './module-shared-sides.js';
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
    "import './page-routes.js';",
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
  'modules/sales/shared/page-routes.ts': "import { loadedOnly } from './domain.js';\nregister(loadedOnly);",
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
      // 不经出口、只被只有服务端用的 cycleA 转用
      ['共用-客户产品订单', 'modules/sales/shared/order-views.ts', '只有服务端用 cycleB（不在出口）'],
    ],
  );
  assert.deepEqual(found.map((v) => v.line), [5, 2, 2, 4, 2, 2, 2]);
});

// 共用层文件用真有的路径（引用按真实项目解析），内容是样例给的：labels 两端都用、它转引 flow-kinds；
// production-plan 只有服务端用；field-names 没有导出名字、只有服务端加载；finance-source 是插座合同；flow-requests 登记成合同却没有插座引、别的模块也引
const FLOW_SHARED = 'modules/flow/shared/';
const contractProject = {
  [FLOW_SHARED + 'index.ts']: "export { both } from './labels.js';",
  [FLOW_SHARED + 'labels.ts']: "import { helper } from './flow-kinds.js';\nexport const both = helper;",
  [FLOW_SHARED + 'flow-kinds.ts']: 'export const helper = 1;',
  [FLOW_SHARED + 'production-plan.ts']: 'export const serverOnly = 1;',
  [FLOW_SHARED + 'finance-source.ts']: 'export const schema = 1;',
  [FLOW_SHARED + 'flow-requests.ts']: 'export const loose = 1;',
  [FLOW_SHARED + 'field-names.ts']: 'register(1);',
  'modules/flow/server/sockets/flow-reads.ts': "import type { schema } from '../../shared/finance-source.js';\nexport type FlowReads = { s: typeof schema };",
  'modules/flow/server/impl.ts': [
    "import { schema } from '../shared/finance-source.js';",
    "import { serverOnly } from '../shared/production-plan.js';",
    "import { loose } from '../shared/flow-requests.js';",
    "import { both } from '../shared/index.js';",
    "import '../shared/field-names.js';",
  ].join('\n'),
  'modules/flow/web/Page.tsx': "import { both } from '../shared/index.js';",
  'modules/sales/server/other.ts': "import { loose } from '../../flow/shared/flow-requests.js';",
};
const sampleContracts = [
  { file: FLOW_SHARED + 'finance-source.ts', why: '样例' },
  { file: FLOW_SHARED + 'flow-requests.ts', why: '样例' },
  { file: FLOW_SHARED + 'gone.ts', why: '样例' },
];

test('shared-one-side：出口以外只有一端用的名字报（经两端都用的共用层文件转用的不报），没有导出名字的文件按文件报，登记的插座合同不报', () => {
  const found = oneSideViolations(project(contractProject), sampleContracts);
  assert.deepEqual(
    found.map((v) => [v.module, v.file, v.what]),
    [
      ['共用-单据流转', FLOW_SHARED + 'production-plan.ts', '只有服务端用 serverOnly（不在出口）'],
      ['共用-单据流转', FLOW_SHARED + 'field-names.ts', '只有服务端引这份共用层文件'],
    ],
  );
});

test('shared-one-side：有名字经出口出去的共用层文件，同文件里不进出口、只有一端用的名字照样按名字报', () => {
  const texts = {
    ...contractProject,
    [FLOW_SHARED + 'labels.ts']: [
      "import { helper } from './flow-kinds.js';",
      'export const both = helper;',
      'export const serverExtra = 2;',
      'export const bothExtra = 3;',
    ].join('\n'),
    'modules/flow/server/extra.ts': "import { serverExtra, bothExtra } from '../shared/labels.js';",
    'modules/flow/web/Extra.tsx': "import { bothExtra } from '../shared/labels.js';",
  };
  const found = oneSideViolations(project(texts), sampleContracts).filter((v) => v.file === FLOW_SHARED + 'labels.ts');
  assert.deepEqual(
    found.map((v) => [v.module, v.line, v.what]),
    [['共用-单据流转', 3, '只有服务端用 serverExtra（不在出口）']],
  );
});

test('shared-one-side：没有名字经出口的共用层文件两端都引，里面只有一端用的名字照样按名字报', () => {
  const texts = {
    ...contractProject,
    [FLOW_SHARED + 'labels.ts']: 'export const bothExtra = 3;\nexport const serverExtra = 2;',
    [FLOW_SHARED + 'index.ts']: "export { helper } from './flow-kinds.js';",
    'modules/flow/server/extra.ts': "import { serverExtra, bothExtra } from '../shared/labels.js';",
    'modules/flow/web/Extra.tsx': "import { bothExtra } from '../shared/labels.js';",
  };
  const found = oneSideViolations(project(texts), sampleContracts).filter((v) => v.file === FLOW_SHARED + 'labels.ts');
  assert.deepEqual(
    found.map((v) => [v.module, v.line, v.what]),
    [['共用-单据流转', 2, '只有服务端用 serverExtra（不在出口）']],
  );
});

test('插座合同：文件没了、本模块插座没引、别的模块也引、已经两端都引的报过期', () => {
  const texts = { ...contractProject, 'modules/flow/web/Other.tsx': "import { schema } from '../shared/finance-source.js';" };
  assert.deepEqual(staleContracts(project(texts), sampleContracts), [
    FLOW_SHARED + 'finance-source.ts：已经不是只有一端引（该进出口或删掉登记）',
    FLOW_SHARED + 'flow-requests.ts：本模块的插座没在引它',
    FLOW_SHARED + 'flow-requests.ts：modules/sales/server/other.ts 也在引它（插座合同只给本模块）',
    FLOW_SHARED + 'gone.ts：文件不在了，从 socketContracts 删掉这条登记',
  ]);
  assert.deepEqual(staleContracts(project(contractProject), sampleContracts.slice(0, 1)), []);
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
    'gone：基础的出口已经不导出它，从 coreStandards 删掉这条登记',
  ]);
});

// 基础服务端、前端出口和合成件的成员（原来只查基础共用层、按整个名字算，下面这些都查不出）
const CORE_SERVER = 'modules/core/server/index.ts';
const CORE_WEB = 'modules/core/web/index.ts';
const coreSides = {
  [CORE]: '',
  [CORE_SERVER]: [
    "export { serverOne, serverTwo, assemblyOnly } from './http/route.js';",
    "export { deletedRecords, dataTable } from './records/audit.js';",
    "export * as nameKeys from './http/name-keys.js';",
  ].join('\n'),
  'modules/core/server/http/route.ts': 'export const serverOne = 1, serverTwo = 2, assemblyOnly = 3;',
  // 每个成员都是别的声明、函数的对象常量是合成件；数据对照表（dataTable）按整个名字算
  'modules/core/server/records/audit.ts': [
    'const remember = () => 1;',
    'export const deletedRecords = { remember, has: () => true, among() { return 1; } };',
    "export const dataTable = { admin: '管理员', staff: '职员' };",
  ].join('\n'),
  'modules/core/server/http/name-keys.ts': 'export const looseKey = 1;\nexport const duplicateKey = 2;',
  [CORE_WEB]: "export * as moneyKit from './money-kit';\nexport { RecordKit } from './record-kit';",
  'modules/core/web/money-kit.ts': 'export const costYuan = 1, amountText = 2, linePrice = 3;',
  'modules/core/web/record-kit.ts': 'const useCatalog = 1, BusinessRecords = 2;\nexport const RecordKit = { useCatalog, BusinessRecords };',
  'modules/sales/server/sample.ts': [
    "import { serverOne, serverTwo, deletedRecords, dataTable, nameKeys } from '../../core/server/index.js';",
    'deletedRecords.has();',
    'dataTable.admin;',
    'const { looseKey } = nameKeys;',
  ].join('\n'),
  // 整个传出去的（看不出取了哪个成员）算全部成员都用了
  'modules/flow/server/sample.ts': [
    "import { serverTwo, deletedRecords, dataTable, nameKeys } from '../../core/server/index.js';",
    'deletedRecords.among();',
    'dataTable.staff;',
    'keep(nameKeys);',
  ].join('\n'),
  'modules/lifecycle/server/sample.ts': "import { deletedRecords } from '../../core/server/index.js';\ndeletedRecords['remember']();",
  'modules/sales/web/Sample.tsx': [
    "import { moneyKit, RecordKit } from '../../core/web/index';",
    'moneyKit.costYuan;',
    'export const A = () => <RecordKit.BusinessRecords />;',
  ].join('\n'),
  'modules/flow/web/Sample.tsx': "import { moneyKit, RecordKit } from '../../core/web/index';\nmoneyKit.amountText;\nconst { useCatalog } = RecordKit;",
  'modules/operations/web/Sample.tsx': "import { moneyKit, RecordKit } from '../../core/web/index';\nmoneyKit.amountText;\nRecordKit.BusinessRecords;",
  // 装配、基础自己、测试不算家
  'src/Sample.tsx': "import { moneyKit } from '../modules/core/web/index';\nimport { assemblyOnly } from '../modules/core/server/index.js';\nmoneyKit.linePrice;",
  'modules/core/web/Sample.tsx': "import { moneyKit } from './index';\nmoneyKit.linePrice;",
  'tests/business/sample.test.ts': "import { moneyKit } from '../../modules/core/web/index';\nmoneyKit.linePrice;",
};

test('core-shared-owner：基础服务端、前端出口也查；合成件按成员算（X.a、X[\'a\']、解构，整个传出去算全部），只有一家在用的成员报', () => {
  const found = coreOwnerViolations(project(coreSides), []);
  assert.deepEqual(
    found.map((v) => [v.module, v.file, v.what]),
    [
      ['单据流转', CORE_SERVER, '基础以外只有 单据流转 在用 deletedRecords.among'],
      ['客户产品订单', CORE_SERVER, '基础以外只有 客户产品订单 在用 deletedRecords.has'],
      ['删除归档', CORE_SERVER, '基础以外只有 删除归档 在用 deletedRecords.remember'],
      ['单据流转', CORE_SERVER, '基础以外只有 单据流转 在用 nameKeys.duplicateKey'],
      ['客户产品订单', CORE_SERVER, '基础以外只有 客户产品订单 在用 serverOne'],
      ['单据流转', CORE_WEB, '基础以外只有 单据流转 在用 RecordKit.useCatalog'],
      ['客户产品订单', CORE_WEB, '基础以外只有 客户产品订单 在用 moneyKit.costYuan'],
    ],
  );
  assert.deepEqual(found.map((v) => v.line), [2, 2, 2, 3, 1, 2, 1]);
});

test('core-shared-owner：成员也能登记成全站标准；登记的成员已不是只有一家在用的报过期', () => {
  const standards = [
    { name: 'moneyKit.costYuan', why: '样例' },
    { name: 'moneyKit.amountText', why: '样例' },
    { name: 'RecordKit.gone', why: '样例' },
  ];
  assert.ok(!coreOwnerViolations(project(coreSides), standards).some((v) => v.what.endsWith('moneyKit.costYuan')));
  assert.deepEqual(staleStandards(project(coreSides), standards), [
    'moneyKit.amountText：已经不是只有一家在用，从 coreStandards 删掉这条登记',
    'RecordKit.gone：基础的出口已经不导出它，从 coreStandards 删掉这条登记',
  ]);
});

/** 两条共用一份真实项目的取数（最贵的是解析全部模块源码） */
const real = projectSocketInput();

test('真实项目：共用层里只有一端用的名字、只有一端引的文件和基线比只许变少，登记的插座合同没过期', () => {
  assert.deepEqual(baselineProblems(followupBaseline.sharedOneSide, oneSideViolations(real)), [], HOW);
  assert.deepEqual(staleContracts(real), [], HOW);
});

test('真实项目：基础三个出口里只有一家在用的名字和合成件成员和基线比只许变少，登记的全站标准没过期', () => {
  const found = coreOwnerViolations(real);
  assert.deepEqual(baselineProblems(followupBaseline.coreSharedOwner, found), [], HOW);
  assert.deepEqual(staleStandards(real), []);
});
