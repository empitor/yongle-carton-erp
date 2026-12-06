import { isWebPath } from './module-refs.js';
/**
 * 按终态检查：页面只请求自己模块的地址（基线只许变小，清零即修完）。
 * 拦什么：src/ 下每个文件（含基础 modules/core/web/、装配 src/ 根目录与 src/mobile/）发出的后端请求，
 * 地址的终态主人不是文件所属终态模块就拦；基线里没记的新违规、或已经修好但还没缩小的基线项都会失败。
 * 为什么：守住模块修复“页面只请求自己模块的地址”的方向，防新增跨模块请求，推动存量清零。
 * 被拦了先想：新违规改代码（走目标模块前端出口或 modules/core/web/slots.tsx 服务接口），不要往基线里加；
 * 已经修好的跑 npm run modules:baseline -- --update 把基线改小。
 * 例外登记在 tests/checks/module-baseline/own-apis.json（只许变小）。
 */
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { baselineProblems } from './module-baseline.js';
import { createOwnApiScanner, ownApiViolations, scanOwnApis } from './module-own-apis.js';
import { all } from './module-refs.js';

type ExpectedViolation = { module: string; what: string };
type OwnApiSample = { name: string; file: string; code: string; expect: ExpectedViolation[] };

let probeCount = 0;
const probe = (dir: string) => dir + '__own_api_probe_' + ++probeCount + '__.tsx';

const finHead = `import { call } from '../ui/index';
import { authorizedRequest } from '../ui/http';
import { exportHref } from './fin-api';
import { ExportLink } from './layout';
declare const id: number;
`;
const uiHead = `import { authorizedRequest } from '../ui/http';
declare const id: number;
`;

const sample = (name: string, file: string, code: string, expect: ExpectedViolation[]): OwnApiSample => ({
  name,
  file,
  code,
  expect,
});

const ownApiSamples: OwnApiSample[] = [
  // ---------- 必须拦住（按终态判定） ----------
  sample(
    '财务页面请求客户产品订单地址（直接与模板拼接）',
    probe('modules/finance/web/'),
    finHead +
      "export const a = () => authorizedRequest('/customers', undefined, 'GET');\n" +
      'export const b = () => authorizedRequest(`/customers/${id}`, undefined, "GET");',
    [
      { module: '财务', what: '请求 /customers（客户产品订单）' },
      { module: '财务', what: '请求 /customers/:id（客户产品订单）' },
    ],
  ),
  sample(
    '基础 src/ui 请求账号地址 /auth/state',
    probe('modules/core/web/'),
    `export const probe = () => fetch('/api/auth/state');`,
    [{ module: '基础', what: '请求 /auth/state（账号）' }],
  ),
  sample(
    '收件箱（modules/inbox/web/）请求识别导入地址 /ai/imports',
    'modules/inbox/web/InboxPasteDialog.tsx',
    uiHead + `export const probe = () => authorizedRequest('/ai/imports/preview', undefined, 'POST');`,
    [{ module: '收件箱', what: '请求 /ai/imports/preview（识别导入）' }],
  ),
  sample(
    '装配（src/ 根目录）请求账号地址 /auth/login',
    probe('src/'),
    `export const probe = () => fetch('/api/auth/login');`,
    [{ module: '装配', what: '请求 /auth/login（账号）' }],
  ),
  sample(
    '单据流转（modules/flow/web/）请求 /purchases：终态主人是采购库存，按终态拦住',
    probe('modules/flow/web/'),
    uiHead + `export const probe = () => authorizedRequest('/purchases/' + id, undefined, 'GET');`,
    [{ module: '单据流转', what: '请求 /purchases/:id（采购库存）' }],
  ),
  sample(
    'call() 接口表键请求别的模块的地址',
    probe('modules/finance/web/'),
    finHead + `export const probe = () => call()('PUT /orders/:id', { params: { id }, body: {} });`,
    [{ module: '财务', what: '请求 /orders/:id（客户产品订单）' }],
  ),
  // ---------- 不该误报 ----------
  sample(
    '财务页面请求自己模块的地址 /finance/vouchers',
    probe('modules/finance/web/'),
    finHead + `export const probe = () => authorizedRequest('/finance/vouchers', undefined, 'GET');`,
    [],
  ),
  sample(
    '采购库存（modules/operations/web/）请求终态归自己的 /purchases 和 /warehouse',
    probe('modules/operations/web/'),
    uiHead +
      `export const a = () => authorizedRequest('/purchases', undefined, 'GET');\n` +
      `export const b = () => authorizedRequest('/warehouse/summary', undefined, 'GET');`,
    [],
  ),
  sample(
    '基础（modules/core/web/）请求自己的 /diagnostics，装配（src/）请求自己的 /health',
    probe('modules/core/web/'),
    `export const probe = () => fetch('/api/diagnostics/problems');`,
    [],
  ),
  sample(
    '装配（src/ 根目录）请求自己模块的地址 /health',
    probe('src/'),
    `export const probe = () => fetch('/api/health');`,
    [],
  ),
  sample(
    '财务的导出地址按接口表的键算：exportHref 和 ExportLink 不误报为其他模块',
    probe('modules/finance/web/'),
    finHead +
      `export const a = () => exportHref('GET /finance/tax/export', { query: { period: '2026-01' } });\n` +
      `export const Probe = () => <ExportLink href={exportHref('GET /finance/archive/download', { query: { period: '2026-01' } })} />;`,
    [],
  ),
  sample(
    '外部地址、页面跳转、静态资源、注释和 JSX 文字不算请求',
    probe('modules/finance/web/'),
    finHead +
      `// authorizedRequest('/customers', undefined, 'GET')\n` +
      `export const a = () => fetch('https://example.com/api/customers');\n` +
      `export const b = () => fetch('//cdn.example.com/x.js');\n` +
      `export const Probe = () => (<><a href="#orders?order=1">订单</a><img src="/favicon.svg" alt="" /><p>/api/customers</p></>);`,
    [],
  ),
  sample(
    '没登记主人的地址不在这里报（由 module-api-owners.test.ts 拦）',
    probe('modules/finance/web/'),
    finHead + `export const probe = () => fetch('/api/unregistered-module/probe');`,
    [],
  ),
];

const api = createOwnApiScanner();
after(() => api.release());

/** 取请求地址只看 .ts、.tsx：src/ 下别的后缀的源码登记在这里，写明为什么里面不会发请求；不在了就删 */
const notScanned: { file: string; why: string }[] = [
  { file: 'modules/assistant/web/capture-worklet.js', why: '录音的 AudioWorklet 处理器，在音频线程里单独跑，不能引用别的模块，也不发请求' },
];

test('src/ 下的源码都是取得到请求地址的 .ts、.tsx，别的后缀登记了为什么不发请求', () => {
  const others = all.filter((f) => isWebPath(f) && !/\.tsx?$/.test(f));
  assert.deepEqual(others.filter((f) => !notScanned.some((n) => n.file === f)), [], '新加的不是 .ts、.tsx 的前端源码看不到里面的请求：改成 .ts、.tsx');
  assert.deepEqual(notScanned.filter((n) => !others.includes(n.file)).map((n) => n.file), [], '已经没有了，从 notScanned 删掉');
});

test('页面只请求自己终态模块的地址：和基线一致，没有新增、也没有已修好未更新的条目', () => {
  assert.deepEqual(baselineProblems('own-apis', scanOwnApis(api)), []);
});

test('页面请求地址按终态判定：跨模块必拦，自己模块、财务封装、外部地址与页面跳转不误报', () => {
  const got = api.refsMany(ownApiSamples.map((s) => ({ file: s.file, text: s.code })));
  const byWhat = (a: ExpectedViolation, b: ExpectedViolation) => a.module.localeCompare(b.module) || a.what.localeCompare(b.what);
  for (const [i, s] of ownApiSamples.entries()) {
    const actual = ownApiViolations(s.file, got[i]).map(({ module, what }) => ({ module, what })).sort(byWhat);
    assert.deepEqual(actual, [...s.expect].sort(byWhat), s.name);
  }
});

test('ownApiViolations 纯函数：保留行号和重复条数，跳过未登记地址，未落进终态模块的路径报错', () => {
  assert.deepEqual(
    ownApiViolations('modules/inbox/web/InboxPage.tsx', [
      { path: '/inbox/items', line: 5 },
      { path: '/ai/imports', line: 12 },
      { path: '/ai/imports', line: 28 },
      { path: '/unregistered/x', line: 30 },
    ]),
    [
      { module: '收件箱', file: 'modules/inbox/web/InboxPage.tsx', line: 12, what: '请求 /ai/imports（识别导入）' },
      { module: '收件箱', file: 'modules/inbox/web/InboxPage.tsx', line: 28, what: '请求 /ai/imports（识别导入）' },
    ],
  );
  assert.throws(() => ownApiViolations('tests/checks/not-in-final.ts', []), /没有落进/);
});
