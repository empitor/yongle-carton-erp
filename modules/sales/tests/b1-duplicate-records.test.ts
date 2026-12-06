// 新建客户、产品前的查重只有一套（modules/sales/server/duplicate-records.ts，名字键在 modules/core/shared/name-keys.ts）：
// 人工新建、识别导入、助手都用它。只用 :memory: 库和虚构数据。
import { salesWrites } from '../../../tests/support/sales-writes.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, AppError, inputRules } from '../../core/server/index.js';
import { assertNewProductAllowed, duplicateCustomers, productDuplicates } from '../server/duplicate-records.js';
import type { ProductLike } from '../server/sockets/sales-for-import.js';
import { nameKey } from '../../core/shared/index.js';

const { duplicateKey, looseKey } = inputRules;
import { customerSchema, productSchema } from '../shared/index.js';

test('名字键三档：宽松只去空白和大小写，名字键再统一全角半角，查重键再去分隔符号', () => {
  assert.equal(looseKey(' 虚构 Box A '), '虚构boxa');
  assert.notEqual(looseKey('ＡＢＣ'), looseKey('abc'), '宽松键不管全角半角（订单指纹口径不变）');
  assert.equal(nameKey('ＡＢＣ 纸箱'), 'abc纸箱');
  for (const v of ['虚构纸箱-A', '虚构纸箱 a', '虚构纸箱（A）', '虚构纸箱(A)', '虚构纸箱_A', '虚构纸箱·A'])
    assert.equal(duplicateKey(v), '虚构纸箱a', v);
  assert.equal(duplicateKey(null), '');
  assert.notEqual(duplicateKey('虚构纸箱A'), duplicateKey('虚构纸箱B'));
});

test('客户查重：分隔符、全角、大小写、末尾标点都不算区别；已归档的也查；空名字不查', () => {
  const store = new Store(':memory:');
  try {
    const a = salesWrites(store).createCustomer(customerSchema.parse({ name: '虚构贸易（甲）' })),
      b = salesWrites(store).createCustomer(customerSchema.parse({ name: 'Fictional Trade Co.' }));
    store.markArchived('customers', b.id, 'fixture');
    assert.deepEqual(duplicateCustomers(store, '虚构贸易-甲').map((r) => r.id), [a.id]);
    assert.deepEqual(duplicateCustomers(store, 'fictional trade co').map((r) => [r.id, r.archived]), [[b.id, true]]);
    assert.deepEqual(duplicateCustomers(store, '虚构贸易乙'), []);
    assert.deepEqual(duplicateCustomers(store, ' - '), []);
  } finally {
    store.close();
  }
});

const box = { length: 300, width: 200, height: 150, dimensionUnit: 'mm' as const, material: 'K=A', flute: 'BC' };

test('产品查重三条：料号相同一律拦；同名同尺寸材质拦；同名不同尺寸材质（或没写全）确认是另一个产品才建；都含已归档', () => {
  const store = new Store(':memory:');
  try {
    const coded = salesWrites(store).createProduct(productSchema.parse({ name: '虚构料号箱', customerProductCode: 'XG-001' })),
      full = salesWrites(store).createProduct(productSchema.parse({ name: '虚构纸箱 甲', ...box })),
      bare = salesWrites(store).createProduct(productSchema.parse({ name: '虚构纸箱甲' }));
    store.markArchived('products', full.id, 'fixture');
    const ids = (input: ProductLike) => {
      const r = productDuplicates(store, input);
      return { code: r.sameCode.map((x) => x.id), same: r.sameProduct.map((x) => x.id), name: r.sameName.map((x) => x.id) };
    };
    // 1. 料号相同（写法不同也算），确认了也不建
    assert.deepEqual(ids({ name: '别的名字', customerProductCode: 'xg 001' }), { code: [coded.id], same: [], name: [] });
    assert.throws(() => assertNewProductAllowed(store, { name: '别的名字', customerProductCode: 'xg 001' }, true), /客户料号“xg 001”已经用在：虚构料号箱/);
    // 2. 同名、尺寸材质都一样（厘米换成毫米比；归档的也算），确认了也不建
    assert.deepEqual(ids({ name: '虚构纸箱-甲', ...box, length: 30, width: 20, height: 15, dimensionUnit: 'cm' }), { code: [], same: [full.id], name: [bare.id] });
    assert.throws(() => assertNewProductAllowed(store, { name: '虚构纸箱甲', ...box }, true), /尺寸、材质都相同的产品：虚构纸箱 甲（300 × 200 × 150 mm \/ K=A \/ BC，已归档）/);
    // 3. 同名、尺寸不同：没确认拦下并列出已有的同名产品，确认了放行
    const bigger = { name: '虚构纸箱甲', ...box, length: 400 };
    assert.deepEqual(ids(bigger), { code: [], same: [], name: [full.id, bare.id] });
    assert.throws(
      () => assertNewProductAllowed(store, bigger, false),
      (e: unknown) => e instanceof AppError && e.code === 'same-name-product' && /虚构纸箱 甲（300 × 200 × 150 mm \/ K=A \/ BC，已归档）；虚构纸箱甲（没写尺寸材质）/.test(e.message),
    );
    assert.equal(assertNewProductAllowed(store, bigger, true).sameName.length, 2);
    // 没写全的说不上相同，也按第 3 条确认
    assert.deepEqual(ids({ name: '虚构纸箱甲' }), { code: [], same: [], name: [full.id, bare.id] });
    assert.deepEqual(ids({ name: '虚构纸箱乙' }), { code: [], same: [], name: [] });
    assert.deepEqual(ids({ name: '', customerProductCode: null }), { code: [], same: [], name: [] });
  } finally {
    store.close();
  }
});

test('产品查重只在同一个客户里查：不同客户允许同名同尺寸、同料号；两边都没定客户算同一组', () => {
  const store = new Store(':memory:');
  try {
    const a = salesWrites(store).createCustomer(customerSchema.parse({ name: '虚构甲客户' })),
      b = salesWrites(store).createCustomer(customerSchema.parse({ name: '虚构乙客户' }));
    salesWrites(store).createProduct(
      productSchema.parse({ name: '虚构通用箱', ...box, customerProductCode: 'CODE-1', customerId: a.id }),
    );
    // 同一客户下同料号、同名同尺寸材质拦下
    assert.throws(
      () => assertNewProductAllowed(store, { name: '别的名字', customerProductCode: 'CODE-1', customerId: a.id }, true),
      /客户料号/,
    );
    assert.throws(
      () => assertNewProductAllowed(store, { name: '虚构通用箱', ...box, customerId: a.id }, true),
      /尺寸、材质都相同的产品/,
    );
    // 不同客户（或未定客户）完全允许同名同尺寸材质、同料号
    assert.deepEqual(productDuplicates(store, { name: '虚构通用箱', ...box, customerProductCode: 'CODE-1', customerId: b.id }), {
      sameCode: [],
      sameProduct: [],
      sameName: [],
    });
    assert.deepEqual(productDuplicates(store, { name: '虚构通用箱', ...box, customerProductCode: 'CODE-1', customerId: null }), {
      sameCode: [],
      sameProduct: [],
      sameName: [],
    });
    // 两边都没定客户（NULL）算同一组
    salesWrites(store).createProduct(productSchema.parse({ name: '虚构无主箱', ...box, customerProductCode: 'NULL-1' }));
    assert.throws(
      () => assertNewProductAllowed(store, { name: '虚构无主箱', ...box, customerId: null }, true),
      /尺寸、材质都相同的产品/,
    );
  } finally {
    store.close();
  }
});
