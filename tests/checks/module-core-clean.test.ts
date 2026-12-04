// 基础不放业务：modules/core/{server,shared,schema,web}/ 里不许新加业务表名和业务结构。
// 历史存量按原范围和前端范围分别记在 core-clean、core-web-clean 基线里，只许变小。
// - 拦什么：新加的非基础表名或业务结构（含导出 type/interface/zod 对象里的业务字段）；修好了没把基线改小；notBusiness 里的误报登记过期或没写原因。
// - 为什么：基础是所有模块都依赖的最底层，放进业务内容会让整个项目绑在一起。
// - 被拦了先想什么办法：业务结构搬回所属模块，写死的表名改成由模块往基础登记；确认不是业务含义的误报再登记进 notBusiness。
// - 例外登记在哪：tests/checks/module-core-clean.ts 的 notBusiness。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { baselineProblems } from './module-baseline.js';
import { typeCases } from './module-core-clean-cases.js';
import {
  CORE_DIRS,
  coreCleanBaselines,
  coreCleanInFile,
  coreFiles,
  notBusiness,
  projectCoreClean,
  scanCoreClean,
  type NotBusiness,
} from './module-core-clean.js';
import { zodCases } from './module-core-clean-zod-cases.js';
import { finalModuleOf, finalModules } from './module-map.js';

const SERVER = 'modules/core/server/sample.ts';
const SHARED = 'modules/core/shared/sample.ts';

test('基础和共用-基础里的业务表名和业务结构只许变少（和基线比），误报清单不许过期', () => {
  const { violations, stale } = projectCoreClean();
  assert.deepEqual(
    notBusiness.filter((item) => !item.why.trim()).map((item) => item.file + ' ' + item.name),
    [],
    'notBusiness 每条都要写清为什么不是业务含义',
  );
  assert.deepEqual(
    stale.map((item) => item.file + ' ' + item.kind + ' ' + item.name + '：已经不再命中，从 notBusiness 删掉'),
    [],
  );
  assert.deepEqual(
    coreCleanBaselines(violations).flatMap(({ check, entries }) => baselineProblems(check, entries)),
    [],
    '基础里不许新加业务表名或业务结构；搬回所属模块或改由模块登记，修好了跑 npm run modules:baseline -- --update',
  );
});

test('回归：基础的各目录（含前端）都扫得到源码，搬家后目录写旧了不会静默扫 0 个', () => {
  const found = coreFiles();
  for (const dir of CORE_DIRS) assert.ok(found.some((f) => f.startsWith(dir + '/')), dir + ' 下一个源码都没扫到');
  assert.deepEqual(found.filter((f) => !CORE_DIRS.some((dir) => f.startsWith(dir + '/'))), []);
});

test('回归：TSX 里的业务表键和业务字段记到前端基线', () => {
  const file = 'modules/core/web/sample.tsx';
  const text = "export type Card = { orderId: number };\nconst labels = { stock_items: <span /> };";
  const [, web] = coreCleanBaselines(coreCleanInFile(file, text));
  assert.deepEqual(web.entries.map((entry) => entry.what), ['结构 Card（客户产品订单）', '表名 stock_items（采购库存）']);
});

test('回归：基础里写 SQL、字符串、模板、对象键碰别的模块的表名被拦，行号准确', () => {
  const code = [
    'const sql = `',
    '  SELECT * FROM orders',
    '  JOIN ${t} ON x = 1 -- fin_events',
    '  JOIN ${u} ON y = suppliers',
    '`;',
    "const name = 'customers';",
    "const map = { stock_items: 1, purchases, order_lines() {}, 'product_marks': 2, ['flow_documents']: true };",
    'type Payload = { users: string[] };',
    "const escaped = 'line1\\nassistant_threads';",
  ].join('\n');
  assert.deepEqual(coreCleanInFile(SERVER, code), [
    { module: '基础', file: SERVER, line: 2, what: '表名 orders（客户产品订单）' },
    { module: '基础', file: SERVER, line: 3, what: '表名 fin_events（财务）' },
    { module: '基础', file: SERVER, line: 4, what: '表名 suppliers（采购库存）' },
    { module: '基础', file: SERVER, line: 6, what: '表名 customers（客户产品订单）' },
    { module: '基础', file: SERVER, line: 7, what: '表名 flow_documents（单据流转）' },
    { module: '基础', file: SERVER, line: 7, what: '表名 order_lines（客户产品订单）' },
    { module: '基础', file: SERVER, line: 7, what: '表名 product_marks（客户产品订单）' },
    { module: '基础', file: SERVER, line: 7, what: '表名 purchases（采购库存）' },
    { module: '基础', file: SERVER, line: 7, what: '表名 stock_items（采购库存）' },
    { module: '基础', file: SERVER, line: 8, what: '表名 users（账号）' },
    { module: '基础', file: SERVER, line: 9, what: '表名 assistant_threads（助手）' },
  ]);
});

test('回归：基础里导出含别的模块名词的类型、接口、zod 结构、常量、函数、类被拦', () => {
  const code = [
    'export type CustomerInput = { name: string };',
    'export interface WarehouseView { id: number }',
    'export const orderSchema = {};',
    'export const MAX_SUPPLIER_COUNT = 10;',
    'export function listDeliveries(id: number): void;',
    'export function listDeliveries(id: number | string) { return id; }',
    'export class VoucherStore {}',
    'export enum PromptKind { A = 1 }',
    'const localAccount = 1;',
    'export { localAccount };',
    "export { helper as productList } from './other.js';",
    'export const passwordHint = "ok";',
    'export const marksTables = "";',
    'export const { orderCount, other: inboxState } = source;',
  ].join('\n');
  assert.deepEqual(coreCleanInFile(SHARED, code), [
    { module: '基础', file: SHARED, line: 1, what: '结构 CustomerInput（客户产品订单）' },
    { module: '基础', file: SHARED, line: 2, what: '结构 WarehouseView（采购库存）' },
    { module: '基础', file: SHARED, line: 3, what: '结构 orderSchema（客户产品订单）' },
    { module: '基础', file: SHARED, line: 4, what: '结构 MAX_SUPPLIER_COUNT（采购库存）' },
    { module: '基础', file: SHARED, line: 5, what: '结构 listDeliveries（单据流转）' },
    { module: '基础', file: SHARED, line: 7, what: '结构 VoucherStore（财务）' },
    { module: '基础', file: SHARED, line: 8, what: '结构 PromptKind（AI接入）' },
    { module: '基础', file: SHARED, line: 10, what: '结构 localAccount（账号）' },
    { module: '基础', file: SHARED, line: 11, what: '结构 productList（客户产品订单）' },
    { module: '基础', file: SHARED, line: 12, what: '结构 passwordHint（账号）' },
    { module: '基础', file: SHARED, line: 13, what: '结构 marksTables（客户产品订单）' },
    { module: '基础', file: SHARED, line: 14, what: '结构 inboxState（收件箱）' },
    { module: '基础', file: SHARED, line: 14, what: '结构 orderCount（客户产品订单）' },
  ]);
});

test('回归：导出名不含业务词，但 type/interface/zod 结构（含本地别名、嵌套、数组）含业务字段被拦，且一个导出只记一条', () => {
  const code = [
    'export const entitySchema = z.object({ customerId: z.number(), orderId: z.number() });',
    'export const lineSchema = z.object({ productId: z.number(), quantity: z.number() });',
    'export const orderSchema = z.object({ lines: z.array(lineSchema) });',
    'const innerLine = z.object({ product_id: z.number() });',
    'export const docSchema = z.object({ lines: z.array(innerLine) });',
    'const extraFields = { supplierId: z.number() };',
    'export const strictSchema = z.strictObject({ id: z.number(), ...extraFields });',
    'const wrap = <T>(s: T) => s;',
    'export const wrappedSchema = wrap(z.object({ password: z.string() }));',
    'type LocalItem = { warehouse_id: number };',
    'export interface BatchPayload { items: LocalItem[]; }',
    'export type DerivedInput = z.infer<typeof innerLine>;',
    'const localOnly = z.object({ voucherNo: z.string() });',
    'export { localOnly };',
  ].join('\n');
  assert.deepEqual(coreCleanInFile(SHARED, code), [
    { module: '基础', file: SHARED, line: 1, what: '结构 entitySchema（客户产品订单）' },
    { module: '基础', file: SHARED, line: 2, what: '结构 lineSchema（客户产品订单）' },
    { module: '基础', file: SHARED, line: 3, what: '结构 orderSchema（客户产品订单）' },
    { module: '基础', file: SHARED, line: 5, what: '结构 docSchema（客户产品订单）' },
    { module: '基础', file: SHARED, line: 7, what: '结构 strictSchema（采购库存）' },
    { module: '基础', file: SHARED, line: 9, what: '结构 wrappedSchema（账号）' },
    { module: '基础', file: SHARED, line: 11, what: '结构 BatchPayload（采购库存）' },
    { module: '基础', file: SHARED, line: 12, what: '结构 DerivedInput（客户产品订单）' },
    { module: '基础', file: SHARED, line: 14, what: '结构 localOnly（财务）' },
  ]);
});

test('回归：基础自己的表、注释、非整词、模块路径、未导出局部名字、原样重导出、只含通用字段的结构不误报', () => {
  const code = [
    "import { x } from './orders.js';",
    "export { CustomerInput } from './domain.js';",
    "type Lazy = import('./customers.js').T;",
    "const load = () => import('./products.js');",
    '// orders customers stock_items fin_events',
    '/* purchase_lines assistant_threads */',
    "const own = ['record_lifecycle', 'business_audit', 'schema_migrations', 'operation_requests', 'number_sequences', 'permanent_record_deletions', 'recent_problems', 'sqlite_sequence'];",
    "const nonWord = ['border', 'reordered', 'my_orders', 'orders_v2', 'flow_', 'fin_', 'assistant_'];",
    'const obj = { border: 1, reordered: 2, record_lifecycle: 3 };',
    'export function orderedSteps() { return [x, load, own, nonWord, obj]; }',
    'const orderLocal = 1;',
    'type CustomerLocal = { id: number };',
    'function handlePurchase() { return orderLocal; }',
    'class StockHelper { items: CustomerLocal[] = []; }',
    'export type SafeType = Lazy | StockHelper | typeof handlePurchase;',
    'export const genericSchema = z.object({ id: z.number(), name: z.string(), version: z.number() });',
    'export interface GenericRecord { id: number; name: string; version: number; updatedAt: string; }',
    'export type GenericPayload = { meta: { id: number; name: string }; items: GenericRecord[] };',
  ].join('\n');
  assert.deepEqual(coreCleanInFile(SERVER, code), []);
});

test('回归：export default 的 zod 结构、对象类型和对象字面量含业务字段被拦，通用字段不误报', () => {
  assert.deepEqual(
    coreCleanInFile(SHARED, 'export default z.object({ customerId: z.number() });'),
    [{ module: '基础', file: SHARED, line: 1, what: '结构 default（客户产品订单）' }],
  );
  assert.deepEqual(
    coreCleanInFile(SHARED, 'export default ({} as { orderId: number });'),
    [{ module: '基础', file: SHARED, line: 1, what: '结构 default（客户产品订单）' }],
  );
  assert.deepEqual(
    coreCleanInFile(SHARED, "import { z } from 'zod';\nconst raw = z.object({ customerId: z.number(), id: z.number() });\nexport default raw.pick({ id: true });"),
    [],
  );
  assert.deepEqual(
    coreCleanInFile(SHARED, 'export default ({ id: 1 } as { id: number; name: string });'),
    [],
  );
});

// 取字段那几组的样例：类型的在 module-core-clean-cases.ts，zod 的（.pick/.omit、掩码）在 module-core-clean-zod-cases.ts
for (const { title, samples } of [...typeCases, ...zodCases])
  test(title, () => {
    for (const { code, hits } of samples)
      assert.deepEqual(
        coreCleanInFile(SHARED, code.join('\n')),
        hits.map(([line, name, owner = '客户产品订单']) => ({ module: '基础', file: SHARED, line, what: '结构 ' + name + '（' + owner + '）' })),
        code.join('\n'),
      );
  });

test('回归：默认导出经本地别名，和直接写 export default { … } 一个结果', () => {
  const hit = (line: number) => [{ module: '基础', file: SHARED, line, what: '结构 default（客户产品订单）' }];
  assert.deepEqual(coreCleanInFile(SHARED, 'export default { customerId: 1 };'), hit(1));
  assert.deepEqual(coreCleanInFile(SHARED, 'const payload = { customerId: 1 };\nexport default payload;'), hit(2));
  assert.deepEqual(coreCleanInFile(SHARED, 'const a = { customerId: 1 };\nconst b = a;\nexport default (b as const);'), hit(3));
  assert.deepEqual(coreCleanInFile(SHARED, 'const payload = {} as { orderId: number };\nexport default payload;'), hit(2));
  assert.deepEqual(coreCleanInFile(SHARED, 'const payload = { customerId: 1 };\nexport { payload as default };'), hit(2));
  assert.deepEqual(coreCleanInFile(SHARED, 'interface Payload { customerId: number }\nexport default Payload;'), hit(2));
  assert.deepEqual(coreCleanInFile(SHARED, 'const payload = { id: 1 };\nexport default payload;'), []);
  assert.deepEqual(coreCleanInFile(SHARED, 'const a = b;\nconst b = a;\nexport default a;'), []);
});

test('回归：用户定留在基础的账号两份按名字放行，换个文件、同文件的新名字和业务字段照样拦', () => {
  const kept = {
    'modules/core/shared/accounts.ts':
      'FinancePermission financePermissions accountLevels AccountLevel accountLevelNames',
    'modules/core/shared/account-scope.ts':
      'financeOnlyAccount financeOnlyApiAllowed financeOnlyToolAllowed financeOnlyPageAllowed financeViewer superAdminAccount',
    'modules/core/server/http/request-auth.ts': 'splitPassword',
  };
  for (const [file, names] of Object.entries(kept))
    assert.deepEqual(coreCleanInFile(file, names.split(' ').map((n) => 'export const ' + n + ' = 1;').join('\n')), []);
  const file = 'modules/core/shared/accounts.ts';
  const added = 'export const accountHints = 1;\nexport type AccountLevel = { customerId: number };\nexport const accountRequestKinds = 1;';
  assert.deepEqual(coreCleanInFile(file, added), [
    { module: '基础', file, line: 1, what: '结构 accountHints（账号）' },
    { module: '基础', file, line: 2, what: '结构 AccountLevel（客户产品订单）' },
    { module: '基础', file, line: 3, what: '结构 accountRequestKinds（账号）' },
  ]);
  assert.deepEqual(coreCleanInFile(SHARED, 'export const accountLevels = 1;'), [
    { module: '基础', file: SHARED, line: 1, what: '结构 accountLevels（账号）' },
  ]);
});

test('回归：终态归别的模块、但还在 modules/core/shared/ 下的文件照样查，module 写基础', () => {
  const file = 'modules/core/shared/sample-account.ts';
  const custom = finalModules.map((m) => (m.name === '账号' ? { ...m, paths: [...m.paths, file] } : m));
  assert.equal(finalModuleOf(file, custom)?.name, '账号');
  assert.deepEqual(coreCleanInFile(file, "export const passwordHint = 'ok';\nconst table = 'users';"), [
    { module: '基础', file, line: 1, what: '结构 passwordHint（账号）' },
    { module: '基础', file, line: 2, what: '表名 users（账号）' },
  ]);
});

test('回归：notBusiness 登记的误报（含按字段窄放行）放行，同结构新增真业务字段仍拦，不再命中时过期检查失败', () => {
  const code = [
    "export type sortOrder = 'asc' | 'desc';",
    "const label = 'orders';",
    'export type Planner = { order: number; name: string };',
    'export type Rules = { planners: Planner[] };',
  ].join('\n');
  assert.deepEqual(coreCleanInFile(SHARED, code, []), [
    { module: '基础', file: SHARED, line: 1, what: '结构 sortOrder（客户产品订单）' },
    { module: '基础', file: SHARED, line: 2, what: '表名 orders（客户产品订单）' },
    { module: '基础', file: SHARED, line: 3, what: '结构 Planner（客户产品订单）' },
    { module: '基础', file: SHARED, line: 4, what: '结构 Rules（客户产品订单）' },
  ]);
  const allowed: NotBusiness[] = [
    { file: SHARED, kind: '结构', name: 'sortOrder', why: '排序方向，不是业务订单' },
    { file: SHARED, kind: '表名', name: 'orders', why: '样例误报' },
    { file: SHARED, kind: '结构', name: 'Planner', field: 'order', why: '执行顺序，不是业务订单' },
  ];
  assert.deepEqual(scanCoreClean([{ file: SHARED, text: code }], allowed), { violations: [], stale: [] });

  const addedRealField = [
    "export type sortOrder = 'asc' | 'desc';",
    "const label = 'orders';",
    'export type Planner = { order: number; customerId: number };',
    'export type Rules = { planners: Planner[] };',
  ].join('\n');
  assert.deepEqual(scanCoreClean([{ file: SHARED, text: addedRealField }], allowed), {
    violations: [
      { module: '基础', file: SHARED, line: 3, what: '结构 Planner（客户产品订单）' },
      { module: '基础', file: SHARED, line: 4, what: '结构 Rules（客户产品订单）' },
    ],
    stale: [],
  });

  const afterFix = 'export const ok = 1;';
  const res = scanCoreClean([{ file: SHARED, text: afterFix }], allowed);
  assert.deepEqual(res.violations, []);
  assert.deepEqual(res.stale, allowed);
});
