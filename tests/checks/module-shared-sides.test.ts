// 共用层放什么（判定在 module-shared-sides.ts，规则见 docs/架构/插座.md“共用层放什么”）。
// - 拦什么：shared-one-side：各模块 shared/ 里只有服务端或只有前端用的名字（算上经共用层别的文件转用的，出口里外都算），
//   没有导出名字、只有一端引的共用层文件；
//   core-shared-owner：基础三个出口（modules/core/{shared,server,web}/index.ts）里基础以外只有一家业务模块在用的名字、
//   合成件（export * as 合成的、成员都是别的声明或函数的对象常量）一律按成员算，只有一家在用的成员；业务模块里基础名字的写法
//   认得的才算用量、认不出的报“写法认不出”（转出、换名或存进别处再转、合成件整个用和下标取……放行名单见 module-core-forms.ts 开头）。
//   都带基线，只许变少（core-shared-owner 清零了，不许再有）。
// - 为什么：共用层只放两端都要的插座和全站标准，一家的东西放回那一家，重写一个模块才不牵动别人；转手不算用，经转手处引的用量看不见。
// - 被拦了先想什么办法：只有一端用的放回那个模块的 server/ 或 web/；只有一家用的基础名字、合成件成员搬进那一家（服务端到 server/、
//   前端到 web/，两端都用才进 shared/）；转出、换名再转基础名字的删掉转手，用的地方直接 import { X } 从基础出口引了点名或点成员。
// - 例外登记在哪：确实是只有一家在用的全站标准登记在 module-shared-sides.ts 的 coreStandards 写理由（合成件按成员登记；登记了却已不是
//   “只有一家在用”的、整个登记合成件的报过期）；插座类型要 typeof 的只有一端用的值登记在 socketContracts（不合条件的报过期）；别的没有例外清单，现在就有的记在 module-baseline/shared-one-side.json、core-shared-owner.json。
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
  'modules/flow/server/sample.ts': [
    "import { serverTwo, deletedRecords, dataTable, nameKeys } from '../../core/server/index.js';",
    'deletedRecords.among();',
    'dataTable.staff;',
    'type Key = typeof nameKeys.duplicateKey;',
  ].join('\n'),
  'modules/lifecycle/server/sample.ts': "import { deletedRecords } from '../../core/server/index.js';\nconst { remember: keep } = deletedRecords;\nkeep();",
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

test('core-shared-owner：基础服务端、前端出口也查；合成件按成员算（X.a、typeof X.a、换名解构），只有一家在用的成员报', () => {
  const found = coreOwnerViolations(project(coreSides), []);
  assert.deepEqual(
    found.map((v) => [v.module, v.file, v.what]),
    [
      ['单据流转', CORE_SERVER, '基础以外只有 单据流转 在用 deletedRecords.among'],
      ['客户产品订单', CORE_SERVER, '基础以外只有 客户产品订单 在用 deletedRecords.has'],
      ['删除归档', CORE_SERVER, '基础以外只有 删除归档 在用 deletedRecords.remember'],
      ['单据流转', CORE_SERVER, '基础以外只有 单据流转 在用 nameKeys.duplicateKey'],
      ['客户产品订单', CORE_SERVER, '基础以外只有 客户产品订单 在用 nameKeys.looseKey'],
      ['客户产品订单', CORE_SERVER, '基础以外只有 客户产品订单 在用 serverOne'],
      ['单据流转', CORE_WEB, '基础以外只有 单据流转 在用 RecordKit.useCatalog'],
      ['客户产品订单', CORE_WEB, '基础以外只有 客户产品订单 在用 moneyKit.costYuan'],
    ],
  );
  assert.deepEqual(found.map((v) => v.line), [2, 2, 2, 3, 3, 1, 2, 1]);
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

// 只有一家在用的合成件：原来只报整个名字、整个登记以后成员就不查了，往里新加只有这一家用的成员永远报不出来
const soloComposite = {
  [CORE]: '',
  [CORE_SERVER]: '',
  [CORE_WEB]: "export { RecordKit } from './record-kit';",
  'modules/core/web/record-kit.ts': 'const a = 1, b = 2, c = 3;\nexport const RecordKit = { a, b, c };',
  'modules/sales/web/Sample.tsx': "import { RecordKit } from '../../core/web/index';\nRecordKit.a;\nRecordKit.b;",
};

test('core-shared-owner：合成件一律按成员报、按成员登记，只有一家在用的合成件也是；整个合成件登记报过期', () => {
  const standards = [
    { name: 'RecordKit', why: '样例' },
    { name: 'RecordKit.a', why: '样例' },
  ];
  assert.deepEqual(
    coreOwnerViolations(project(soloComposite), standards).map((v) => v.what),
    ['基础以外只有 客户产品订单 在用 RecordKit.b'],
  );
  assert.deepEqual(staleStandards(project(soloComposite), standards), [
    'RecordKit：是合成件，整个登记会盖住以后新加进来的成员，改成按成员登记（RecordKit.成员）',
  ]);
});

// 本家文件转出基础的名字、本家别的文件从那里引：转手不算用，用量就藏起来了（原来 soloHelper 只有客户产品订单在用也报不出）
const coreForward = {
  [CORE]: '',
  [CORE_SERVER]: '',
  [CORE_WEB]: "export { RecordKit } from './record-kit';\nexport { soloHelper } from './solo';",
  'modules/core/web/record-kit.ts': 'const a = 1, b = 2;\nexport const RecordKit = { a, b };',
  'modules/core/web/solo.ts': 'export const soloHelper = 1;',
  'modules/flow/web/Sample.tsx': "import { RecordKit } from '../../core/web/index';\nRecordKit.a;\nRecordKit.b;",
  'modules/operations/web/Sample.tsx': "import { RecordKit } from '../../core/web/index';\nRecordKit.a;\nRecordKit.b;",
  'modules/sales/web/kit.ts': "// 转手\nexport { RecordKit, soloHelper } from '../../core/web/index';",
  'modules/sales/web/Sample.tsx': "import { RecordKit, soloHelper } from './kit';\nRecordKit.b;\nsoloHelper;",
  // 装配不算家（业务模块也不许从装配引），转出不报
  'src/kit.ts': "export { soloHelper } from '../modules/core/web/index';",
};

test('core-shared-owner：业务模块转出基础的名字（export … from 基础）一律报', () => {
  assert.deepEqual(
    coreOwnerViolations(project(coreForward), []).map((v) => [v.module, v.file, v.line, v.what]),
    [['客户产品订单', 'modules/sales/web/kit.ts', 2, '客户产品订单 转出基础的 RecordKit、soloHelper（要用直接从基础的出口引）']],
  );
});

// 基础名字的写法认得的才算用量、认不出的报：helper 函数、TABLE 对照表、LIMIT 常数、Shape 类型、kit 合成件
const FORMS = "import { helper, TABLE, kit, type Shape } from '../../core/server/index.js';\n";
const ASIDE = '（要用的地方直接从基础的出口引）';
const ONLY = '（基础的名字只认 import { X } from 基础的出口）';
const WHOLE = '整个拿来用（只认 kit.成员 和 const { 成员 } = kit）';
const SAME = ' 和从基础引进来的名字重名（本地另起的同名绑定分不清是不是基础的，换个名字）';
const formSamples: Record<string, string> = {
  'ns.ts': "import * as core from '../../core/server/index.js';\ncore.helper();",
  'default.ts': "import core from '../../core/server/index.js';",
  'dynamic.ts': "export const load = () => import('../../core/server/index.js');",
  'require.ts': "const core = require('../../core/server/index.js');",
  'equals-alias.ts': FORMS + 'export import run = kit.a;',
  'import-type.ts': "export type H = import('../../core/server/index.js').Shape;",
  'forward.ts': "export * from '../../core/server/index.js';",
  'export-named.ts': FORMS + 'export { helper };',
  'export-default.ts': FORMS + 'export default TABLE;',
  'alias.ts': FORMS + 'export const run = helper;\nexport type Same = Shape;',
  'packed.ts': FORMS + 'export const tools = { helper, list: [TABLE] };\nconst k = TABLE as object;\nexport { k };',
  'returns.ts': FORMS + 'export const get = () => TABLE;\nexport const api = { run: () => helper, table() { return TABLE; } };',
  'assign.ts': FORMS + 'export const box: Record<string, unknown> = {};\nbox.run = helper;\nglobalThis.table = TABLE;\nexport function install(to: Record<string, unknown>) {\n  to.a = kit.a;\n}',
  'unwrap.ts': FORMS + "const t = { table: TABLE };\nexport const again = t.table;\nexport const pick = (k: 'table') => t[k];\nconst { table: h } = t;\nexport { h };",
  'static.ts': FORMS + 'export class Tools {\n  static run = helper;\n  own = helper;\n}',
  'whole.ts': FORMS + "keep(kit);\nconst all = { ...kit };\nkit['a']();\nconst { a, ...rest } = kit;",
  'more.ts': FORMS + "export const byKey = new Map([['h', helper]]);\nexport let late: unknown;\nlate ??= helper;\nexport const { a: first } = kit;",
  // 按文字筛时也不能放过：原样装起来的调用、await、yield 交出去，换名的句首正好落在截取的一段开头
  'frozen.ts': FORMS + 'export const frozen = Object.freeze(TABLE);',
  'awaited.ts': FORMS + 'export const wait = async () => await helper;',
  'yielded.ts': FORMS + 'export function* each() {\n  yield TABLE;\n}',
  'padded.ts': FORMS + 'export const padded: ' + 'T'.repeat(283) + ' = helper;',
  // 像注释的代码：行内块注释后面、字符串里的 //、以 * 开头的续行
  'comments.ts': FORMS + "/* 注 */ export const run = helper;\nconst note = 'a // b'; export const again = TABLE;\nexport const odd = 0\n  * 1 || helper;\n// 注释里的 helper、TABLE 不算",
  // 本地另起和基础名字同名的绑定：局部变量（藏住合成件成员的用量）、参数、类型参数、catch
  'shadow.ts': FORMS + 'function local() {\n  const kit = { a: 1 };\n  return kit.a;\n}\nexport const run = (helper: number) => helper + 1;\nfunction each<Shape>(x: Shape) {\n  return x;\n}\ntry {\n  helper();\n} catch (TABLE) {\n  keep(TABLE);\n}',
  // 每处字样单看都像在用、按文字筛也得交给整份解析的：带类型的参数、没有函数体的签名、函数类型的类型参数、映射类型、索引签名
  'shadow-param.ts': FORMS + 'export function twice(helper: number) {\n  return helper * 2;\n}\nkit.a();',
  'shadow-sign.ts': FORMS + 'interface Api {\n  run(TABLE: number): void;\n}\nhelper(kit.a);',
  'shadow-generic.ts': FORMS + 'type Make = <Shape>(x: Shape) => Shape;\nhelper(kit.a);',
  'shadow-mapped.ts': FORMS + "type Flags = { [TABLE in 'a' | 'b']: boolean };\nhelper(kit.a);",
  'shadow-index.ts': FORMS + 'type Counts = { [Shape: string]: number };\nhelper(kit.a);',
  // 认得的：调用、new、类型、取成员、按键取值、运算、当参数、本地换名和解构、常数、本类字段、本地对象、函数返回的新对象
  'allowed.ts': [
    "import { helper, TABLE, LIMIT, kit, type Shape } from '../../core/server/index.js';",
    "import { z } from 'zod';",
    'helper();',
    'new Thing(helper);',
    "const v: Shape = { a: TABLE.a.length + LIMIT + TABLE['a'].length };",
    'const schema = z.object({ run: z.custom(helper), a: z.literal(TABLE.a) });',
    'const local = helper;',
    'local();',
    'const { a, b: second } = kit;',
    'kit.b(a, second);',
    'type Local = Shape;',
    'export const cfg = { limit: LIMIT };',
    'class Own {\n  x = helper;\n  constructor() {\n    this.y = TABLE;\n  }\n}',
    'const box: Record<string, unknown> = {};',
    'box.table = TABLE;',
    'export function build() {\n  return { run: helper, list: [TABLE] };\n}',
    'const frozen = Object.freeze({ helper });',
    'frozen.helper();',
    'export async function load() {\n  return await helper();\n}',
  ].join('\n'),
};
const formProject = {
  [CORE]: '',
  [CORE_WEB]: '',
  [CORE_SERVER]: "export { helper, TABLE, LIMIT, type Shape } from './kit/parts.js';\nexport * as kit from './kit/members.js';",
  'modules/core/server/kit/parts.ts': "export const helper = () => 1;\nexport const TABLE = { a: '甲' };\nexport const LIMIT = 5;\nexport type Shape = { a: number };",
  'modules/core/server/kit/members.ts': 'export const a = () => 1;\nexport const b = () => 2;',
  ...Object.fromEntries(Object.entries(formSamples).map(([name, text]) => ['modules/sales/server/' + name, text])),
  // 认不出的写法不算用量：单据流转只经 import * as 用 helper，helper 仍是只有客户产品订单在用
  'modules/flow/server/ns.ts': "import * as core from '../../core/server/index.js';\ncore.helper();",
};

test('core-shared-owner：基础的名字只认 import { X } 后点名、点成员等几种写法；转出、换名或存进别处再转、合成件整个用和下标取、本地另起同名的绑定都报“写法认不出”，也不算用量', () => {
  const found = coreOwnerViolations(project(formProject), []);
  const forms = found.filter((v) => !v.what.startsWith('基础以外只有')).map((v) => [v.file.replace(/^modules\/\w+\/server\//, ''), v.line, v.what]);
  const pass = (label: string) => '写法认不出：' + label;
  assert.deepEqual(forms.sort((x, y) => String(x[0]).localeCompare(String(y[0])) || Number(x[1]) - Number(y[1]) || String(x[2]).localeCompare(String(y[2]))), [
    ['alias.ts', 2, pass('helper 换名或存进 run 再转出' + ASIDE)],
    ['alias.ts', 3, pass('Shape 换名或存进 Same 再转出' + ASIDE)],
    ['assign.ts', 3, pass('helper 赋给别处（box.run = helper）')],
    ['assign.ts', 4, pass('TABLE 赋给别处（globalThis.table = TABLE）')],
    ['assign.ts', 6, pass('kit.a 赋给别处（to.a = kit.a）')],
    ['awaited.ts', 2, pass('helper 由转出的函数原样交出去' + ASIDE)],
    ['comments.ts', 2, pass('helper 换名或存进 run 再转出' + ASIDE)],
    ['comments.ts', 3, pass('TABLE 换名或存进 again 再转出' + ASIDE)],
    ['comments.ts', 4, pass('helper 换名或存进 odd 再转出' + ASIDE)],
    ['default.ts', 1, pass("import core from '../../core/server/index.js';" + ONLY)],
    ['dynamic.ts', 1, pass("import('../../core/server/index.js')" + ONLY)],
    ['equals-alias.ts', 2, pass('kit.a 换名或存进 run 再转出' + ASIDE)],
    ['export-default.ts', 2, pass('TABLE 转出去了' + ASIDE)],
    ['export-named.ts', 2, pass('helper 转出去了' + ASIDE)],
    ['forward.ts', 1, "客户产品订单 转出基础的 export * from '../../core/server/index.js';（要用直接从基础的出口引）"],
    ['frozen.ts', 2, pass('TABLE 换名或存进 frozen 再转出' + ASIDE)],
    ['import-type.ts', 1, pass("import('../../core/server/index.js').Shape" + ONLY)],
    ['more.ts', 2, pass('helper 换名或存进 byKey 再转出' + ASIDE)],
    ['more.ts', 4, pass('helper 赋给别处（late ??= helper）')],
    ['more.ts', 5, pass('kit.a 换名或存进 first 再转出' + ASIDE)],
    ['ns.ts', 1, pass("import * as core from '../../core/server/index.js';" + ONLY)],
    ['ns.ts', 1, pass("import * as core from '../../core/server/index.js';" + ONLY)],
    ['packed.ts', 2, pass('helper 换名或存进 tools 再转出' + ASIDE)],
    ['packed.ts', 2, pass('TABLE 换名或存进 tools 再转出' + ASIDE)],
    ['packed.ts', 3, pass('TABLE 换名或存进 k 再转出' + ASIDE)],
    ['padded.ts', 2, pass('helper 换名或存进 padded 再转出' + ASIDE)],
    ['require.ts', 1, pass("require('../../core/server/index.js')" + ONLY)],
    ['returns.ts', 2, pass('TABLE 由转出的函数原样交出去' + ASIDE)],
    ['returns.ts', 3, pass('helper 由转出的函数原样交出去' + ASIDE)],
    ['returns.ts', 3, pass('TABLE 由转出的函数原样交出去' + ASIDE)],
    ['shadow-generic.ts', 2, pass('Shape' + SAME)],
    ['shadow-index.ts', 2, pass('Shape' + SAME)],
    ['shadow-mapped.ts', 2, pass('TABLE' + SAME)],
    ['shadow-param.ts', 2, pass('helper' + SAME)],
    ['shadow-sign.ts', 3, pass('TABLE' + SAME)],
    ['shadow.ts', 3, pass('kit' + SAME)],
    ['shadow.ts', 6, pass('helper' + SAME)],
    ['shadow.ts', 7, pass('Shape' + SAME)],
    ['shadow.ts', 12, pass('TABLE' + SAME)],
    ['static.ts', 3, pass('helper 换名或存进 Tools.run 再转出' + ASIDE)],
    ['unwrap.ts', 3, pass('TABLE 换名或存进 again 再转出' + ASIDE)],
    ['unwrap.ts', 4, pass('TABLE 由转出的函数原样交出去' + ASIDE)],
    ['unwrap.ts', 5, pass('TABLE 换名或存进 h 再转出' + ASIDE)],
    ['whole.ts', 2, pass('合成件 kit ' + WHOLE)],
    ['whole.ts', 3, pass('合成件 kit ' + WHOLE)],
    ['whole.ts', 4, pass('合成件 kit ' + WHOLE)],
    ['whole.ts', 5, pass('合成件 kit ' + WHOLE)],
    ['yielded.ts', 2, pass('TABLE 由转出的函数原样交出去' + ASIDE)],
  ]);
  assert.ok(found.some((v) => v.what === '基础以外只有 客户产品订单 在用 helper'));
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
