// 产品编辑窗（src/editors/ProductEditor.tsx）和产品详情“规格”一节（src/records/PartyProductDetails.tsx）：栏目叫法、
// 长度上限和校验收得下的一样、所属客户格读回下单情况之前的样子、单位没确认、规格那一行。虚构数据，渲染成 HTML。
// 仓库里没有能跑 effect 的渲染器：读回下单情况以后的锁定、未锁定、读失败，和同名确认后按钮换字，
// 在浏览器里走（scripts/ui-check/flow-product-editor.mjs）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ProductEditor from '../../src/editors/ProductEditor.js';
import { ProductDetail } from '../../src/records/PartyProductDetails.js';
import { productSchema, type Customer, type Product } from '../../shared/business/index.js';

const at = '2026-11-28T00:00:00.000Z';
const product: Product = {
  id: 5, version: 2, name: '虚构外箱', length: 420, width: 320, height: 300, dimensionUnit: 'mm',
  material: 'K=A', flute: 'BC', requirements: '四色印刷', priceCents: 250, priceExact: '2.5000',
  customerId: 3, customerName: '虚构客户甲', customerProductCode: 'KH-1', createdAt: at, updatedAt: at,
};
const customer: Customer = {
  id: 3, version: 1, name: '虚构客户甲', contact: '王工', phone: '0574-0001', address: '', notes: '', sites: [],
  createdAt: at, updatedAt: at,
};
const noop = () => {};
const editor = (props: Partial<Parameters<typeof ProductEditor>[0]> = {}) =>
  renderToStaticMarkup(h(ProductEditor, { close: noop, saved: noop, ...props }));

/** 各格的标签，按窗口里的先后 */
const labels = (html: string) => [...html.matchAll(/<span class="form-field-label">([^<]*)/g)].map((m) => m[1]);
/** 标签是这一句的那一格（整个 label 块） */
function field(html: string, label: string) {
  const blocks = html.split('<label class="field form-field').slice(1);
  const found = blocks.find((b) => b.includes('<span class="form-field-label">' + label + '<'));
  assert.ok(found, '没有“' + label + '”这一格');
  return found;
}
const maxLengthOf = (html: string, label: string) => Number(/maxLength="(\d+)"/.exec(field(html, label))?.[1]);
/** 校验收得下的最长：n 个字能过、多一个字就拒 */
function schemaMax(key: string, n: number) {
  const parsed = (len: number) => productSchema.safeParse({ ...product, [key]: '箱'.repeat(len) }).success;
  return parsed(n) && !parsed(n + 1);
}

test('新建产品：栏目叫法和先后照栏目表；产品名称必填；所属客户读清单时不能选；规格还没有写“—”；底栏“保存产品”', () => {
  const html = editor();
  assert.match(html, /aria-label="新建产品"/);
  assert.deepEqual(labels(html), [
    '产品名称', '客户料号', '客户', '附属于', '长', '宽', '高', '尺寸单位',
    '材质 / 配纸', '楞型', '参考单价（元）', '加工要求', '规格',
  ]);
  assert.match(field(html, '产品名称'), /<em class="required-mark" aria-label="必填">\*<\/em>/);
  assert.match(html, /<h3>尺寸<\/h3><\/header><p class="ed-hint">单位不确定就先不选。<\/p>/);
  assert.match(html, /<h3>材料、加工和价格<\/h3>/);
  const owner = field(html, '客户');
  assert.match(owner, /aria-label="所属客户"[^>]*disabled=""[^>]*placeholder="正在加载客户…"/);
  assert.match(owner, /<small class="form-field-hint">填了客户只出现在该客户的订单里；留空所有客户订单都能选。<\/small>/);
  assert.doesNotMatch(owner, /不指定/);
  assert.match(field(html, '附属于'), /aria-label="附属于哪个产品"[^>]*placeholder="不附属于别的产品"/);
  assert.doesNotMatch(field(html, '附属于'), /不附属</);
  assert.match(field(html, '规格'), /<output class="sales-output">—<\/output>/);
  assert.match(html, /<span class="editor-footer-note">只有名称必填，其余可以以后补。<\/span>/);
  assert.match(html, /<button type="submit"[^>]*class="primary">保存产品<\/button>/);
});

test('产品窗各格的长度上限和校验收得下的最长一样（多打一个字服务端也会拒）', () => {
  const html = editor();
  const limits = {
    name: maxLengthOf(html, '产品名称'),
    customerProductCode: maxLengthOf(html, '客户料号'),
    material: maxLengthOf(html, '材质 / 配纸'),
    flute: maxLengthOf(html, '楞型'),
    requirements: maxLengthOf(html, '加工要求'),
  };
  assert.deepEqual(limits, { name: 100, customerProductCode: 100, material: 100, flute: 50, requirements: 500 });
  for (const [key, n] of Object.entries(limits)) assert.ok(schemaMax(key, n), key + ' 页面上限 ' + n + ' 和校验对不上');
});

test('从客户那边新建（带客户清单和默认客户）：所属客户已选好、能改，旁边一个“不指定”', () => {
  const owner = field(editor({ customers: [customer], defaultCustomerId: 3 }), '客户');
  assert.match(owner, /<div class="combobox" data-value="3"><input role="combobox" aria-label="所属客户"/);
  assert.doesNotMatch(owner, /disabled/);
  assert.match(owner, /value="虚构客户甲"/);
  assert.match(owner, /<button type="button" class="secondary">不指定<\/button>/);
});

test('编辑已有产品：下单情况读回来之前所属客户只读、写明正在核对；长宽高带单位，规格、参考单价照已存的', () => {
  const html = editor({ value: product, customers: [customer] });
  assert.match(html, /aria-label="编辑产品"/);
  const owner = field(html, '客户');
  assert.match(owner, /<output class="unit-fixed" aria-label="所属客户">虚构客户甲<\/output>/);
  assert.doesNotMatch(owner, /role="combobox"/);
  assert.match(owner, /<small class="form-field-hint">正在核对产品是否下过单，核对完成前暂不能更改所属客户。<\/small>/);
  assert.deepEqual(labels(html).slice(4, 8), ['长（mm）', '宽（mm）', '高（mm）', '尺寸单位']);
  assert.match(field(html, '尺寸单位'), /<option value="mm" selected="">毫米（mm）<\/option>/);
  assert.match(field(html, '规格'), /<output class="sales-output">420 × 320 × 300 mm \/ K=A \/ BC \/ 四色印刷<\/output>/);
  assert.match(field(html, '参考单价（元）'), /value="2.50"/);
  assert.match(field(html, '客户料号'), /value="KH-1"/);
  assert.match(html, /保存产品<\/button>/);
});

test('单位没确认的旧尺寸：下拉停在“单位待确认（原文：寸）”，长宽高不带单位，规格只写数字', () => {
  const html = editor({ value: { ...product, dimensionUnit: null, dimensionUnitRaw: '寸' }, customers: [customer] });
  assert.deepEqual(labels(html).slice(4, 8), ['长', '宽', '高', '尺寸单位']);
  assert.match(field(html, '尺寸单位'), /<option value="" selected="">单位待确认（原文：寸）<\/option>/);
  assert.match(field(html, '规格'), /<output class="sales-output">420 × 320 × 300 \/ K=A \/ BC \/ 四色印刷<\/output>/);
});

const detail = (row: Partial<Product> & { parentProductId?: number | null }) =>
  renderToStaticMarkup(h(ProductDetail, { row: { ...product, ...row } }));
/** 详情“规格”一节的每一项：[叫法, 值] */
function specFacts(html: string) {
  const at = html.indexOf('<h3>规格</h3>');
  assert.ok(at >= 0, '没有“规格”一节');
  const facts = html.slice(at, html.indexOf('</dl>', at));
  return [...facts.matchAll(/<dt>([^<]*)<\/dt><dd>(.*?)<\/dd>/g)].map((m) => [m[1], m[2].replace(/<[^>]+>/g, '')]);
}

test('产品详情“规格”一节：叫法和先后照栏目表；附属了才有“附属于”并链到主产品，不附属时这一项不出', () => {
  const parented = detail({ parentProductId: 9 });
  assert.deepEqual(specFacts(parented).map(([label]) => label), [
    '客户', '尺寸', '附属于', '客户料号', '材质 / 配纸', '楞型', '参考单价', '加工要求',
  ]);
  assert.match(parented, /<dt>附属于<\/dt><dd><a href="#products\?record=9">/);
  assert.deepEqual(specFacts(detail({ parentProductId: null })), [
    ['客户', '虚构客户甲'],
    ['尺寸', '420 × 320 × 300 mm'],
    ['客户料号', 'KH-1'],
    ['材质 / 配纸', 'K=A'],
    ['楞型', 'BC'],
    ['参考单价', '2.50 元'],
    ['加工要求', '四色印刷'],
  ]);
  assert.match(detail({}), /<dt>客户<\/dt><dd><a href="#customers\?record=3">虚构客户甲<\/a><\/dd>/);
});

test('产品详情“规格”一节：没定客户写“未指定（所有客户都能选）”，没定价、没填的写“—”', () => {
  const facts = specFacts(
    detail({
      customerId: null, customerName: undefined, priceCents: 0, priceExact: undefined, customerProductCode: '',
      material: '', flute: '', requirements: '', length: null, width: null, height: null, dimensionUnit: null,
    }),
  );
  assert.deepEqual(facts, [
    ['客户', '未指定（所有客户都能选）'],
    ['尺寸', '—'],
    ['客户料号', '—'],
    ['材质 / 配纸', '—'],
    ['楞型', '—'],
    ['参考单价', '—'],
    ['加工要求', '—'],
  ]);
});
