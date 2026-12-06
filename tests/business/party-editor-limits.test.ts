// 客户、厂区、供应商、产品编辑窗的长度上限只一处：输入框上不写字面数，取 modules/core/shared/domain.ts 的 textRules.limits 和名称上限，
// 而且每一格取的就是它填的那个栏目的上限：读出每一格的上限（按源码里写的式子取值）和它绑定的栏目（value={form.栏目}），
// 和那个栏目的校验收得下的最长比；栏目自己有同名上限键的必须取它（两个键数值碰巧一样也查得出取错）。
// 客户编辑窗、供应商编辑窗各自的渲染与字段校验测试归各自模块的 tests/。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';
import type { z } from 'zod';
import * as core from '../../modules/core/shared/index.js';
import * as sales from '../../modules/sales/shared/index.js';
import * as operations from '../../modules/operations/shared/index.js';

type Shape = Record<string, z.ZodType>;
/** 各编辑窗的源码和它的格子要过的校验（共用的联系方式格客户、供应商两边都要对得上） */
const editors: Record<string, { shape: Shape }[]> = {
  'modules/sales/web/CustomerEditor.tsx': [sales.customerSchema],
  'modules/sales/web/CustomerSites.tsx': [sales.customerSchema.shape.sites.unwrap().element],
  'modules/sales/web/party-fields.tsx': [sales.customerSchema, operations.supplierSchema],
  'modules/operations/web/SupplierEditor.tsx': [operations.supplierSchema],
  'modules/sales/web/ProductEditor.tsx': [sales.productSchema],
};
/** 输入框上限式子里能用的名字：取自各模块出口 */
const scope: Record<string, unknown> = { ...core, ...sales, ...operations };
const limitKeys = new Set(Object.keys(core.textRules.limits));

type Cell = { file: string; line: number; limit: ts.Expression; bound?: ts.Expression };
function cells(file: string, text = readFileSync(file, 'utf8')): Cell[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: Cell[] = [];
  const attr = (attrs: ts.JsxAttributes, name: string) => {
    const a = attrs.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === name);
    const init = a && ts.isJsxAttribute(a) ? a.initializer : undefined;
    return init && ts.isJsxExpression(init) ? init.expression : init;
  };
  const visit = (n: ts.Node): void => {
    if (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) {
      const limit = attr(n.attributes, 'maxLength');
      if (limit) {
        const line = source.getLineAndCharacterOfPosition(n.getStart()).line + 1;
        found.push({ file, line, limit, bound: attr(n.attributes, 'value') });
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(source);
  return found;
}
const allCells = Object.keys(editors).flatMap((file) => cells(file));
const at = (c: Cell) => `${c.file}:${c.line}`;

/** value={form.x}、value={form.x || ''} 绑定的栏目名；value={site[key]} 返回 [key 这个名字] */
function boundField(e?: ts.Expression): string | [string] | undefined {
  if (!e) return undefined;
  if (ts.isBinaryExpression(e)) return boundField(e.left);
  if (ts.isParenthesizedExpression(e)) return boundField(e.expression);
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  if (ts.isElementAccessExpression(e) && ts.isIdentifier(e.argumentExpression)) return [e.argumentExpression.text];
  return undefined;
}
/** 上限式子的值：名字从出口里取，a.b.c 逐层取 */
function valueOf(e: ts.Expression): unknown {
  if (ts.isIdentifier(e)) return scope[e.text];
  if (ts.isPropertyAccessExpression(e)) {
    const owner = valueOf(e.expression);
    return typeof owner === 'object' && owner !== null ? Object.getOwnPropertyDescriptor(owner, e.name.text)?.value : undefined;
  }
  return undefined;
}
/** 栏目校验收得下 n 个字、收不下 n+1 个 */
const fits = (field: z.ZodType, n: number) =>
  field.safeParse('箱'.repeat(n)).success && !field.safeParse('箱'.repeat(n + 1)).success;

test('档案编辑窗的输入框上限不写字面数，只取校验那一份', () => {
  const literal = allCells.filter((c) => ts.isNumericLiteral(c.limit) || ts.isStringLiteral(c.limit)).map(at);
  assert.deepEqual(literal, []);
});

function problemsOf(list: Cell[]) {
  const problems: string[] = [];
  for (const c of list) {
    const field = boundField(c.bound);
    if (field === undefined) {
      problems.push(at(c) + '：看不出这一格填的是哪个栏目（value 写成 form.栏目）');
      continue;
    }
    if (Array.isArray(field)) {
      // 按 key 循环出来的格子：上限也要按同一个 key 取
      const same = ts.isElementAccessExpression(c.limit) && c.limit.argumentExpression.getText() === field[0];
      if (!same) problems.push(at(c) + '：格子按 ' + field[0] + ' 取栏目，上限却不是按它取的');
      continue;
    }
    if (ts.isPropertyAccessExpression(c.limit) && limitKeys.has(field) && c.limit.name.text !== field)
      problems.push(at(c) + '：这一格填 ' + field + '，上限却取了 ' + c.limit.name.text);
    const n = valueOf(c.limit);
    if (typeof n !== 'number') {
      problems.push(at(c) + '：上限 ' + c.limit.getText() + ' 取不到数');
      continue;
    }
    for (const schema of editors[c.file]) {
      const rule = schema.shape[field];
      if (!rule) problems.push(at(c) + '：校验里没有 ' + field + ' 这个栏目');
      else if (!fits(rule, n)) problems.push(at(c) + '：' + field + ' 页面上限 ' + n + ' 和校验收得下的最长对不上');
    }
  }
  return problems;
}

test('档案编辑窗每一格的上限取的是它填的栏目的，和那个栏目的校验一样', () => {
  assert.deepEqual(problemsOf(allCells), []);
});

/** 把源码里的一处换掉再查：换出来的那份要报出问题 */
function mutated(file: string, from: string, to: string) {
  const text = readFileSync(file, 'utf8');
  assert.ok(text.includes(from), file + ' 里找不到 ' + from + '，跟着源码改这条测试');
  return problemsOf(cells(file, text.replace(from, to)));
}

test('检查认得出取错的键：数值不同的、数值碰巧一样的、按 key 循环的都报', () => {
  const party = 'modules/sales/web/party-fields.tsx';
  assert.equal(mutated(party, 'maxLength={textRules.limits.address}', 'maxLength={textRules.limits.notes}').length, 3);
  const product = 'modules/sales/web/ProductEditor.tsx';
  assert.equal(core.textRules.limits.material, core.textRules.limits.customerProductCode);
  assert.equal(mutated(product, 'maxLength={textRules.limits.material}', 'maxLength={textRules.limits.customerProductCode}').length, 1);
  const sites = 'modules/sales/web/CustomerSites.tsx';
  assert.equal(mutated(sites, 'maxLength={textRules.limits[key]}', 'maxLength={textRules.limits.contact}').length, 1);
});
