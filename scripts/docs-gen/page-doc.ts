// 生成 docs/生成/页面表.md：前端有哪些页面、各收什么查询参数，记录链接种类，服务端往前端递哪些页面链接。
// 页面和参数从各模块 shared/page-routes.ts 真登记进页面引擎的取（经各模块 shared/index.ts 加载，再 pageRegistry.describe()；
// 下面少引了哪个模块，静态扫出的登记和真登记上的对不上，生成时报错），
// 页面归哪份登记文件、服务端递出的链接照 tests/checks/page-links.ts 静态扫；flowDocHref、记录链接真拼两次得出页面和参数。
// 不加载 server/ 的代码。输出是确定的：页面按导航先后，记录链接按种类，服务端链接按文件、页面排。
import '../../shared/business-pages/index.js';
import '../../modules/ai/shared/index.js';
import '../../modules/finance/shared/index.js';
import '../../modules/import/shared/index.js';
import '../../modules/inbox/shared/index.js';
import '../../modules/system/shared/index.js';
import { flowDocHref, isFlowKind } from '../../modules/flow/shared/index.js';
import { isPageId, pageIdOf, pageParams, pageRegistry } from '../../modules/core/shared/index.js';
import { finalModuleOf } from '../../tests/checks/module-map.js';
import { pageRoutes, serverLinkCalls, type ArchivedArg, type PageLinkCall } from '../../tests/checks/page-links.js';
import { code, docHeader, table } from './markdown.js';

export const PAGE_DOC = 'docs/生成/页面表.md';

const HEADER = docHeader(
  '页面表',
  '写前端、重写一个模块，要知道有哪些页面、地址带什么参数、服务端会往前端递哪些页面链接；加页面、加参数、服务端递链接之前看',
  '页面和参数取自各模块 `modules/<模块>/shared/page-routes.ts` 登记进页面引擎（`modules/core/shared/pages.ts`）的真实内容，' +
    '服务端递出的链接静态扫源码（`tests/checks/page-links.ts`）。改了页面登记或服务端的链接就跑 `npm run docs:gen`；' +
    '`tests/checks/docs-generated.test.ts` 核对这份是不是最新。',
);

const RULES = [
  '- 页面地址写成 `#页面编号?参数=值&参数=值`，只由页面引擎拼和读：拼用 `pageHref`（单据用 `flowDocHref`，记录用 `pageRegistry.recordHref`、`recordLink`），' +
    '读用 `pageParams`。别处手写、拼接页面地址或手工读参数由 `tests/checks/page-hrefs.test.ts` 拦。',
  '- 每页由所属模块在 `modules/<模块>/shared/page-routes.ts` 用 `pageRegistry.register` 登记，参数类型经 `ErpPageParamRegistry` 扩充，页面编号或参数写错编译不过。',
  '- 取值：开关写 `1`，不是就不带；数字是正整数；数字列表是逗号隔开的正整数；日期写 `YYYY-MM-DD`；文字按网址编码；可选值只认列出的几个。' +
    '拼地址时没登记的参数、空值、`false`、空列表都省掉；读的时候认不出的取值当没给。',
  '- 服务端递出的链接：服务端和共用层源码里的这几样调用。写死的值写成 `参数=值`（`true` 写成 `=1`），变量只写参数名；' +
    '页面或参数是变量的记“不定”并照抄那次调用，写法认不出的生成时直接报错。',
  '- 前后端只经两张表连：地址照 `docs/生成/接口表.md`，页面照这份。',
  '',
];

const KIND = { flag: '开关', number: '数字', numbers: '数字列表', date: '日期', text: '文字', choice: '可选值' } as const;
type Described = ReturnType<typeof pageRegistry.describe>;
type Routes = ReturnType<typeof pageRoutes>;
const moduleOf = (file: string) => finalModuleOf(file)?.name ?? '没落进终态模块';

/** 页面或记录链接种类登记在哪份文件；没有或不止一份就报错 */
function homeOf(routes: Routes, key: string, what: 'pages' | 'records') {
  const homes = routes.filter((r) => r[what].includes(key));
  if (homes.length !== 1) throw new Error(`${key} 在 shared/page-routes.ts 里登记了 ${homes.length} 处：页面表认不出归谁`);
  return homes[0].file;
}

/** 静态扫出的登记和页面引擎里真登记上的要一模一样（多了少了都报错，不静默漏掉） */
function checkCovered(described: Described, routes: Routes) {
  const diff = (listed: string[], loaded: string[]) => [
    ...listed.filter((k) => !loaded.includes(k)),
    ...loaded.filter((k) => !listed.includes(k)),
  ];
  const extra = [
    ...diff(routes.flatMap((r) => r.pages), described.pages.map((p) => p.id)),
    ...diff(routes.flatMap((r) => r.records), described.records.map((r) => r.kind)),
  ];
  if (extra.length) throw new Error(`页面登记文件里写的和页面引擎里登记上的对不上：${extra.join('、')}`);
}

function paramsCell(params: Described['pages'][number]['params']) {
  const parts = Object.entries(params).map(
    ([name, shape]) => code(name) + ' ' + KIND[shape.kind] + ('values' in shape ? '（' + shape.values.map(code).join('、') + '）' : ''),
  );
  return parts.length ? parts.join('、') : '—';
}

/** 一个参数值写成文字（和地址里一样：true 写 1，列表逗号隔开） */
const valueText = (v: unknown) => (v === true ? '1' : Array.isArray(v) ? v.join(',') : String(v));

/**
 * 真拼两次（编号 1 和 2；归档传变量的一次带一次不带，写死 true 的两次都带）：两次一样的是写死的值，记 参数=值；
 * 不一样或只出现一次的是变量，只记参数名
 */
function resolved(make: (id: number, archived?: boolean) => string | null, archived: ArchivedArg) {
  const [a, b] = [make(1, archived === 'none' ? undefined : true), make(2, archived === 'fixed' ? true : undefined)];
  const page = a ? pageIdOf(a) : null;
  if (!a || !b || !page) throw new Error('链接拼不出：' + a);
  const read = (href: string) =>
    Object.entries(pageParams(page, href) as Record<string, unknown>).filter(
      ([, v]) => v !== undefined && v !== false && !(Array.isArray(v) && !v.length),
    );
  const second = new Map(read(b).map(([k, v]) => [k, valueText(v)]));
  const params = read(a).map(([k, v]) => (second.get(k) === valueText(v) ? k + '=' + valueText(v) : k));
  return { page, params };
}

/** 服务端一次调用落到的页面、参数和经哪样拼的；页面是变量的记不定 */
function target(call: PageLinkCall): { page: string; params: string[]; via: string } {
  const unclear = call.unclear ? '；不定：' + code(call.unclear) : '';
  if (call.via === 'pageHref') {
    if (call.page !== undefined && !isPageId(call.page)) throw new Error(`${call.file} 的 pageHref 用了没登记的页面 ${call.page}`);
    return { page: call.page === undefined ? '不定' : call.page, params: call.params, via: 'pageHref' + unclear };
  }
  const { kind } = call;
  if (kind === undefined) return { page: '不定', params: [], via: call.via + unclear };
  const make =
    call.via === 'flowDocHref'
      ? (id: number, archived?: boolean) => {
          if (!isFlowKind(kind)) throw new Error(`${call.file} 的 flowDocHref 用了不认识的单据种类 ${kind}`);
          return flowDocHref(kind, id, archived);
        }
      : (id: number) => pageRegistry.recordHref(kind, id);
  const { page, params } = resolved(make, call.archived);
  return { page, params, via: `${call.via}（${kind}）` };
}

/** 每种链接一行：同一文件里页面、参数、拼法都一样的几次调用并成一行 */
function linkRows(order: string[]) {
  const rows = new Map<string, { file: string; page: string; via: string; params: string }>();
  for (const call of serverLinkCalls()) {
    const t = target(call);
    const params = t.params.map(code).join('、') || '—';
    rows.set([call.file, t.page, params, t.via].join(' '), { file: call.file, page: t.page, via: t.via, params });
  }
  return [...rows.values()]
    .sort(
      (a, b) =>
        a.file.localeCompare(b.file) ||
        order.indexOf(a.page) - order.indexOf(b.page) ||
        a.via.localeCompare(b.via) ||
        a.params.localeCompare(b.params),
    )
    .map((r) => [code(r.file), moduleOf(r.file), r.page === '不定' ? r.page : code(r.page), r.params, r.via]);
}

/** 页面表文档的全文 */
export function pageDoc() {
  const described = pageRegistry.describe();
  const routes = pageRoutes();
  checkCovered(described, routes);
  const pages = [...described.pages].sort((a, b) => a.rank - b.rank);
  const pageRows = pages.map((p) => {
    const file = homeOf(routes, p.id, 'pages');
    return [code(p.id), p.title + (p.short ? '（' + p.short + '）' : ''), p.group, moduleOf(file), code(file), paramsCell(p.params)];
  });
  const recordRows = [...described.records]
    .sort((x, y) => x.kind.localeCompare(y.kind))
    .map((r) => {
      const file = homeOf(routes, r.kind, 'records');
      const { page, params } = resolved((id) => pageRegistry.recordHref(r.kind, id), 'none');
      return [code(r.kind), r.name, code(page), params.map(code).join('、') || '—', moduleOf(file), code(file)];
    });
  const lines = [
    ...HEADER,
    ...RULES,
    '## 页面',
    '',
    ...table(['页面编号', '中文名（手机短名）', '分组', '模块', '登记文件', '查询参数'], pageRows),
    '## 记录链接种类',
    '',
    '不依赖记录主人的页面（财务来源、库存流水、批次）按种类经 `pageRegistry.recordHref`、`recordLink` 拿链接和叫法。',
    '',
    ...table(['种类', '叫法', '页面', '带的参数', '模块', '登记文件'], recordRows),
    '## 服务端递出的页面链接',
    '',
    ...table(['文件', '模块', '页面', '带的参数', '经'], linkRows(pages.map((p) => p.id))),
  ];
  return lines.join('\n').trimEnd() + '\n';
}
