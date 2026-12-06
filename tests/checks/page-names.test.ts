// 页面引擎三样名字的放行名单（tests/checks/page-names.ts）：全站代码零问题；84 条样例该报的报、合规的不报。
// 样例来自检查收口的攻击清单：ok 认得的写法；a 换名、别名；b 转出再转入；c 整模块、运行时加载；d 存进对象或数组、解构、下标；
// e 登记的位置；f 泛型、typeof、条件类型；g 同名的假象；w 前端。原来的检查漏的 21 条（a-6、b-2~b-6、c-4~c-11、e-2、e-5、e-7、w 组）都在里面；c-13~c-24、ok-9~ok-11 是第 1 步改成放行名单时加的（createRequire、eval、Function、路径不是字面量的 import()、绝对路径）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { all, isServerPath, isSharedPath, isWebPath } from './module-refs.js';
import { judgePageNames, pageNameProblems } from './page-names.js';

// 全站代码按服务端、共用层、前端分三条查（一条查全站单跑超 1 秒）；三块合起来正好是全站代码
const sides = { 服务端: all.filter(isServerPath), 共用层: all.filter(isSharedPath), 前端: all.filter(isWebPath) };

test('服务端、共用层、前端三块合起来正好是全站代码，一份不漏', () => {
  assert.deepEqual(all.filter((f) => !isServerPath(f) && !isSharedPath(f) && !isWebPath(f)), []);
});

for (const [side, code] of Object.entries(sides))
  test(`${side}代码里页面引擎的三样名字都写在认得的位置`, () => {
    assert.ok(code.length > 0, side + '一份代码都没扫到，检查失效');
    assert.deepEqual(pageNameProblems(code), []);
  });

const core = "'../../core/shared/index.js'";
const flow = "'../../flow/shared/index.js'";
const server = 'modules/sample/server/sample.ts';
const web = 'modules/sample/web/Sample.tsx';
const routes = 'modules/sample/shared/page-routes.ts';
const imp = (names: string, from = core) => 'import { ' + names + ' } from ' + from + ';\n';
type Sample = [id: string, expect: '报' | '合规', file: string, code: string];

const samples: Sample[] = [
  ['ok-1 直接调用', '合规', server, imp('pageHref') + "export const a = pageHref('orders', { order: 1 });"],
  ['ok-2 flowDocHref 直接调用', '合规', server, imp('flowDocHref', flow) + "export const a = flowDocHref('task', 1);"],
  ['ok-3 记录链接', '合规', web, imp('pageRegistry') + "export const a = pageRegistry.recordHref('task', 1) ?? pageRegistry.recordLink('task', 1)?.href;"],
  ['ok-4 登记文件', '合规', routes, imp('pageRegistry') + 'const { flag } = pageRegistry.params;\npageRegistry.register({ a: { title: 1, read: (p) => ({ on: flag(p.get("on")) }) } });'],
  ['ok-5 包一层函数（页面表记不定）', '合规', server, imp('pageHref') + 'export const open = (page, q) => pageHref(page, { q });'],
  ['ok-6 注释和字符串里提到', '合规', server, "// pageHref as href、pageRegistry['register']\nexport const say = 'const reg = pageRegistry; reg.register({})';"],
  ['ok-7 只为副作用引出口', '合规', server, 'import ' + flow + ';\nexport const a = 1;'],
  ['ok-8 同一句里引别的名字换名', '合规', server, imp('pageHref, pages as table') + "export const a = pageHref('orders') + table.orders.title;"],
  ['ok-9 import() 字面量引别的文件', '合规', web, "export const load = () => import('./Other.js');"],
  ['ok-10 import() 字面量引包', '合规', server, "export const load = () => import('node:fs');"],
  ['ok-11 import type 整模块只拿类型', '合规', server, 'import type * as core from ' + core + ";\nexport type H = (typeof core)['page' + 'Href'];"],
  ['a-1 换名引入', '报', server, imp('pageHref as href') + "export const a = href('orders');"],
  ['a-2 换名引入 pageRegistry', '报', web, imp('pageRegistry as reg') + 'reg.register({ a: spec });'],
  ['a-3 别的名字换成这三样', '报', server, imp('pages as pageHref') + 'export const a = pageHref;'],
  ['a-4 存成别的名字', '报', server, imp('pageHref') + "const make = pageHref;\nexport const a = make('orders');"],
  ['a-5 别名套两层', '报', web, imp('pageRegistry') + 'const a = pageRegistry;\nconst b = a;\nb.register({ a: spec });'],
  ['a-6 标识符写成转义', '报', server, 'import { page\\u0048ref as h } from ' + core + ";\nexport const a = h('orders');"],
  ['a-7 转义标识符直接调用（就是 pageHref）', '合规', server, 'import { page\\u0048ref } from ' + core + ";\nexport const a = page\\u0048ref('orders');"],
  ['b-1 换名转出', '报', server, 'export { pageHref as href } from ' + core + ';'],
  ['b-2 不换名转出（不是登记的出口）', '报', server, 'export { pageHref } from ' + core + ';'],
  ['b-3 引入后本地转出', '报', server, imp('pageRegistry') + 'export { pageRegistry };'],
  ['b-4 export *', '报', server, 'export * from ' + core + ';'],
  ['b-5 export * as', '报', server, 'export * as core from ' + core + ';'],
  ['b-6 从别的文件引这三样', '报', server, "import { pageHref } from './relay.js';\nexport const a = pageHref('orders');"],
  ['b-7 默认导出', '报', server, imp('pageRegistry') + 'export default pageRegistry;'],
  ['c-1 整模块引入点成员', '报', server, 'import * as core from ' + core + ";\nexport const a = core.pageHref('orders');"],
  ['c-2 整模块引入字符串下标', '报', server, 'import * as core from ' + core + ";\nexport const a = core['pageHref']('orders');"],
  ['c-3 整模块引入拼出来的下标', '报', server, 'import * as core from ' + core + ";\nexport const a = core['page' + 'Href']('orders');"],
  ['c-4 整模块引入交给别的函数', '报', server, 'import * as core from ' + core + ';\nexport const a = Object.values(core);'],
  ['c-5 整模块引入引擎本身', '报', 'modules/core/web/sample.ts', "import * as p from '../shared/pages.js';\nexport const a = p['page' + 'Registry'];"],
  ['c-6 动态引入', '报', server, 'export const a = async () => (await import(' + core + "))['page' + 'Href']('orders');"],
  ['c-7 动态引入解构（字符串键）', '报', server, 'const { ["pageRegistry"]: r } = await import(' + core + ');\nr.register({});'],
  ['c-8 require', '报', server, 'const core = require(' + core + ");\nexport const a = core['page' + 'Href']('orders');"],
  // refsOf 不认 import x = require；文字里写了 import x = 的文件也整份看，这里照报（本项目 tsc 另报 TS1202）
  ['c-9 import = require', '报', server, 'import core = require(' + core + ");\nexport const a = core['page' + 'Href']('orders');"],
  ['c-10 默认引入', '报', server, 'import core from ' + core + ';\nexport const a = core;'],
  ['c-11 路径绕一下还是出口', '报', server, "import * as core from './../../core/shared/index.js';\nexport const a = Object.values(core);"],
  ["c-12 类型里 import('…')", '报', server, 'type H = typeof import(' + core + ").pageHref;\nexport const a = 1 as unknown as H;"],
  ['c-13 createRequire 造的 require 换名', '报', server, "import { createRequire } from 'node:module';\nconst req = createRequire(import.meta.url);\nconst c = req(" + core + ");\nexport const a = c['page' + 'Href']('orders');"],
  ['c-14 整模块引 node:module 再点 createRequire', '报', server, "import * as m from 'node:module';\nconst req = m.createRequire(import.meta.url);\nexport const a = req(" + core + ');'],
  ['c-15 require 存成别的名字再调', '报', server, 'const r = require;\nexport const a = r(' + core + ');'],
  ['c-16 直接 eval 取本地绑定', '报', server, imp('pageHref') + "export const a = eval('page' + 'Href')('orders');"],
  ['c-17 globalThis.eval 里动态引入', '报', server, 'export const a = globalThis.eval("import(\'../../core/shared/index.js\')");'],
  ['c-18 转义写的 eval', '报', server, imp('pageHref') + "export const a = ev\\u0061l('page' + 'Href')('orders');"],
  ['c-19 new Function 里动态引入', '报', server, 'export const a = new Function("return import(\'../../core/shared/index.js\')")();'],
  ['c-20 require.resolve 再 import()', '报', server, 'const p = require.resolve(' + core + ");\nexport const a = async () => (await import(p))['page' + 'Href']('x');"],
  ['c-21 import() 路径是变量（指向别的文件也报）', '报', server, "const p = './other.js';\nexport const a = () => import(p);"],
  ['c-22 import() 模板字符串', '报', server, "export const a = async () => (await import(`../../core/shared/index.js`))['page' + 'Href']('x');"],
  ['c-23 绝对路径整模块引入', '报', server, "import * as core from '/repo/modules/core/shared/index.js';\nexport const a = Object.values(core);"],
  ['c-24 file: 地址 import()', '报', server, "export const a = () => import('file:///repo/modules/core/shared/index.js');"],
  ['d-1 放进对象（简写）', '报', server, imp('pageHref') + 'export const kit = { pageHref };'],
  ['d-2 放进对象（写键）', '报', server, imp('pageHref') + 'export const kit = { href: pageHref };'],
  ['d-3 放进数组', '报', server, imp('pageHref, flowDocHref') + 'export const fns = [pageHref];'],
  ['d-4 当参数传', '报', server, imp('pageHref') + "export const xs = ['orders'].map(pageHref);"],
  ['d-5 解构 pageRegistry', '报', web, imp('pageRegistry') + 'const { register } = pageRegistry;\nregister({ a: spec });'],
  ['d-6 字符串下标', '报', web, imp('pageRegistry') + "pageRegistry['register']({ a: spec });"],
  ['d-7 算出来的下标', '报', web, imp('pageRegistry') + "const k = 'register';\npageRegistry[k]({ a: spec });"],
  ['d-8 取成员不调用', '报', web, imp('pageRegistry') + 'const reg = pageRegistry.register;\nreg({ a: spec });'],
  ['d-9 .call / .bind', '报', server, imp('pageHref') + "export const a = pageHref.call(null, 'orders');\nexport const b = pageHref.bind(null);"],
  ['d-10 展开', '报', web, imp('pageRegistry') + 'export const all = { ...pageRegistry };'],
  ['d-11 可选链调用成员', '报', web, imp('pageRegistry') + 'pageRegistry?.register({ a: spec });'],
  ['d-12 条件表达式里当值', '报', server, imp('pageHref, flowDocHref', core) + "export const f = (doc) => (doc ? flowDocHref : pageHref)('orders');"],
  ['d-13 模板标签', '报', server, imp('pageHref') + 'export const a = pageHref`orders`;'],
  ['d-14 Reflect / Object 取', '报', web, imp('pageRegistry') + "Reflect.get(pageRegistry, 'register')({ a: spec });"],
  ['e-1 别处登记', '报', web, imp('pageRegistry') + 'pageRegistry.register({ a: spec });'],
  ['e-2 登记文件里放进函数再登记', '报', routes, imp('pageRegistry') + 'export const later = () => pageRegistry.register({ a: spec });'],
  ['e-3 登记文件里登记两次', '报', routes, imp('pageRegistry') + 'pageRegistry.register({ a: spec });\npageRegistry.register({ b: spec });'],
  ['e-4 登记文件里 register.call', '报', routes, imp('pageRegistry') + 'pageRegistry.register.call(pageRegistry, { a: spec });'],
  ['e-5 别处用 params', '报', web, imp('pageRegistry') + 'export const { flag } = pageRegistry.params;'],
  ['e-6 应用代码里用 describe', '报', server, imp('pageRegistry') + 'export const table = pageRegistry.describe();'],
  ['e-7 登记文件里另开链接函数', '报', routes, imp('pageHref, pageRegistry') + "export const orderHref = (id) => pageHref('orders', { order: id });\npageRegistry.register({ a: spec });"],
  ['e-8 登记文件的记录链接里拼链接', '合规', routes, imp('pageHref, pageRegistry') + "pageRegistry.register({ a: spec }, { order: { name: '订单', href: (id) => pageHref('orders', { order: id }) } });"],
  ['f-1 typeof', '报', server, imp('pageHref') + 'export type H = typeof pageHref;'],
  ['f-2 typeof 链', '报', web, imp('pageRegistry') + 'export type R = Parameters<typeof pageRegistry.register>[0];'],
  ['f-3 条件类型里 typeof', '报', server, imp('pageHref') + 'export type H<T> = T extends string ? typeof pageHref : never;'],
  ['f-4 泛型参数里 typeof', '报', server, imp('pageHref') + 'export const a = new Map<string, typeof pageHref>();'],
  ['f-5 只引类型再 typeof', '报', server, 'import type { pageRegistry } from ' + core + ';\nexport type R = typeof pageRegistry;'],
  ['g-1 起同名的本地函数', '报', server, "const pageHref = (p) => '#' + p;\nexport const a = pageHref('orders');"],
  ['g-2 同名参数', '报', server, "export const f = (pageHref) => pageHref('orders');"],
  ['g-3 同名属性', '报', server, "export const a = kit.pageHref('orders');"],
  ['g-4 模板字面量里调用', '合规', server, imp('pageHref') + "export const a = `打开 ${pageHref('orders')} 看看`;"],
  ['w-1 前端换名引入', '报', web, imp('pageHref as href') + "export const a = href('orders') + '?order=1';"],
  ['w-2 前端当值传', '报', web, imp('pageHref') + "export const xs = ['orders'].map(pageHref);"],
  ['w-3 前端整模块引入', '报', web, 'import * as core from ' + core + ";\nexport const a = core.pageHref('orders') + '?order=1';"],
  ['w-4 前端存成别的名字', '报', web, imp('flowDocHref', flow) + "const doc = flowDocHref;\nexport const a = doc('task', 1) + '&edit=1';"],
];

test('放行名单的样例：该报的报、合规的不报（84 条）', () => {
  assert.equal(samples.length, 84);
  const wrong = samples.flatMap(([id, expect, file, code]) => {
    const got = judgePageNames(file, code).problems.length ? '报' : '合规';
    return got === expect ? [] : [`${id}：该${expect}，判成${got}`];
  });
  assert.deepEqual(wrong, []);
});
