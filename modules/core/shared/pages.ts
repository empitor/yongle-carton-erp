import { dateSchema } from './domain.js';
import { datePresets, type DatePreset } from './date-ranges.js';

/**
 * 全站页面地址引擎：各模块通过 registerPages 登记自己页面的编号、中文名、所在分组、顺序和查询参数解析规则，
 * 并通过 declare global { interface ErpPageParamRegistry } 扩充静态查询参数类型。
 * 页面链接只由 pageHref / withPageQuery / withPageTab（及单据流转的 flowDocHref）生成，读参数用 pageParams。
 */

declare global {
  // 各模块在自己的页面登记文件里扩充，PageId 与 PageParams 由此派生
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ErpPageParamRegistry {}
}

export const pageGroups = ['工作台', '销售', '采购', '生产', '仓储', '财务', '系统'] as const;
export type PageGroup = (typeof pageGroups)[number];

export type PageMeta = { readonly title: string; readonly short?: string; readonly group: PageGroup };
export type PageSpec = PageMeta & {
  readonly rank: number;
  readonly read: (p: URLSearchParams) => Record<string, unknown>;
};

export type PageId = keyof ErpPageParamRegistry & string;
export type PageParams<P extends PageId> = ErpPageParamRegistry[P];
export type PageParamsInput<P extends PageId> = {
  [K in keyof PageParams<P>]?: PageParams<P>[K] extends number[] ? readonly number[] : PageParams<P>[K];
};
export type TabbedPageId = {
  [K in PageId]: 'tab' extends keyof PageParams<K> ? K : never;
}[PageId];
export type PageTab<P extends TabbedPageId> = NonNullable<PageParams<P>['tab']>;

const flag = (v: string | null): boolean => v === '1';
const posInt = (v: string | null): number | undefined => {
  if (!v || !/^[1-9]\d{0,15}$/.test(v)) return undefined;
  const n = Number(v);
  return Number.isSafeInteger(n) && String(n) === v ? n : undefined;
};
const posInts = (v: string | null): number[] =>
  (v || '')
    .split(',')
    .map(posInt)
    .filter((n): n is number => n !== undefined);
const text = (v: string | null): string | undefined => (v ? v : undefined);
const isoDate = (v: string | null): string | undefined => (v && dateSchema.safeParse(v).success ? v : undefined);
const oneOf =
  <const T extends readonly string[]>(values: T) =>
  (v: string | null): T[number] | undefined =>
    values.find((x) => x === v);
/** 地址上的日期范围（range=1、2、3、all、custom），不认识的当没给 */
const readDatePreset: (v: string | null) => DatePreset | undefined = oneOf(datePresets);
const readOnly = (p: URLSearchParams) => ({ q: text(p.get('q')) });

/** 各模块登记页面查询参数解析规则时共用的基础解析器 */
const pageParamHelpers = { flag, posInt, posInts, text, isoDate, oneOf, readDatePreset, readOnly };

const registry = new Map<string, PageSpec>();
const allowedParamKeys = new Map<string, ReadonlySet<string>>();
type RecordPage = { name: string; href: (id: number) => string };
const recordPages = new Map<string, RecordPage>();
const metaTable: Record<string, PageMeta> = {};
const orderedIds: PageId[] = [];

/** 已登记的全部页面元数据（按模块加载时由 registerPages 填入） */
export const pages: Readonly<Record<string, PageMeta>> = metaTable;

export const isPageId = (id: string): id is PageId => Object.hasOwn(metaTable, id);

/** 登记一组页面及其查询参数解析规则，可选附带记录链接构造器供不依赖本模块的页面复用 */
function registerPages(entries: Record<string, PageSpec>, records?: Record<string, RecordPage>) {
  for (const [id, spec] of Object.entries(entries)) {
    registry.set(id, spec);
    metaTable[id] = { title: spec.title, ...(spec.short ? { short: spec.short } : {}), group: spec.group };
    allowedParamKeys.set(id, new Set(Object.keys(spec.read(new URLSearchParams()))));
  }
  if (records) {
    for (const [kind, record] of Object.entries(records)) recordPages.set(kind, record);
  }
  const next = [...registry.entries()]
    .sort(([, a], [, b]) => a.rank - b.rank)
    .map(([id]) => id)
    .filter(isPageId);
  orderedIds.splice(0, orderedIds.length, ...next);
}

/** 生成已登记记录种类的页面链接；未登记返回 null */
function recordHref(kind: string, id: number): string | null {
  return recordPages.get(kind)?.href(id) ?? null;
}

/** 跨模块展示关联记录时复用登记好的地址和叫法。 */
function recordLink(kind: string, id: number) {
  const page = recordPages.get(kind);
  return page ? { href: page.href(id), name: page.name } : null;
}

/** 各模块登记页面、参数解析器和跨模块记录链接的统一入口 */
export const pageRegistry = { register: registerPages, params: pageParamHelpers, recordHref, recordLink };

export const isPageInGroup = (id: string, group: PageGroup): boolean => isPageId(id) && pages[id].group === group;
export const pageTitle = (id: PageId): string => pages[id].title;
export const pageShortTitle = (id: PageId): string => {
  const meta: PageMeta = pages[id];
  return meta.short ?? meta.title;
};
export const pagesInGroup = (group: PageGroup): PageId[] => orderedIds.filter((id) => pages[id].group === group);

/** 从 #页面?参数（或裸页面名）取页面编号，未登记返回 null */
export function pageIdOf(hash: string): PageId | null {
  const cleaned = hash.startsWith('#') ? hash.slice(1) : hash;
  const id = cleaned.split('?')[0];
  return isPageId(id) ? id : null;
}

/** 是不是本站登记过的页面地址（#页面 或 #页面?参数，不带换行、空字符或第二个 #） */
export function isPageHref(url: unknown): url is string {
  if (typeof url !== 'string' || /[\r\n\u0000]/.test(url)) return false;
  if (!/^#[a-z-]+(?:\?[^#]*)?$/.test(url)) return false;
  return pageIdOf(url) !== null;
}

function encodeParam(value: unknown): string | null {
  if (value === undefined || value === null || value === false || value === '') return null;
  if (value === true) return '1';
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? String(value) : null;
  if (Array.isArray(value)) {
    const nums = value.filter((n): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0);
    return nums.length ? nums.join(',') : null;
  }
  return typeof value === 'string' ? encodeURIComponent(value) : null;
}

function requireSpec(page: string): PageSpec {
  const spec = registry.get(page);
  if (!spec) throw new Error('页面未登记：' + page);
  return spec;
}

function buildHref(page: PageId, params?: Record<string, unknown>): string {
  requireSpec(page);
  if (!params) return '#' + page;
  const allowed = allowedParamKeys.get(page);
  const parts: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (!allowed?.has(key)) continue;
    const encoded = encodeParam(value);
    if (encoded !== null) parts.push(key + '=' + encoded);
  }
  return parts.length ? '#' + page + '?' + parts.join('&') : '#' + page;
}

/** 拼出带 # 的页面地址；参数名和类型按页面登记表核对，未登记参数、空值、false、空数组一律省略 */
export function pageHref<P extends PageId>(page: P, params?: PageParamsInput<P>): string;
export function pageHref(page: PageId, params?: Record<string, unknown>): string {
  return buildHref(page, params);
}

/** 从完整地址（#页面?参数）或搜索串（?a=1 / a=1）取出查询参数；带了别的页面或未知页面编号时返回空 */
function queryOf(page: PageId, hashOrSearch: string): URLSearchParams {
  if (!hashOrSearch) return new URLSearchParams();
  if (hashOrSearch.startsWith('?')) return new URLSearchParams(hashOrSearch.slice(1));
  const at = hashOrSearch.indexOf('?');
  if (hashOrSearch.startsWith('#')) {
    if (pageIdOf(hashOrSearch) !== page) return new URLSearchParams();
    return new URLSearchParams(at >= 0 ? hashOrSearch.slice(at + 1) : '');
  }
  if (at >= 0) {
    const head = hashOrSearch.slice(0, at);
    // 裸查询串的值本身可能带 ?（如 q=A?B&order=42）：? 前含 = 就按完整查询串读
    if (head.includes('=')) return new URLSearchParams(hashOrSearch);
    return head === page ? new URLSearchParams(hashOrSearch.slice(at + 1)) : new URLSearchParams();
  }
  return hashOrSearch.includes('=') ? new URLSearchParams(hashOrSearch) : new URLSearchParams();
}

/** 读取某个页面的查询参数（按登记的类型解析，不认识的取值忽略） */
export function pageParams<P extends PageId>(page: P, hashOrSearch?: string): PageParams<P>;
export function pageParams(page: PageId, hashOrSearch = ''): Record<string, unknown> {
  return requireSpec(page).read(queryOf(page, hashOrSearch));
}

/** 保留地址里该页已登记的参数，替换或追加搜索词 q */
export function withPageQuery(href: string, q?: string): string {
  const id = pageIdOf(href);
  if (!id) throw new Error('页面不存在。');
  if (!q) return href;
  return buildHref(id, { ...requireSpec(id).read(queryOf(id, href)), q });
}

/** 保留该页已登记的其他查询参数，切换到指定页签 tab */
export function withPageTab<P extends TabbedPageId>(page: P, hash: string, tab: PageTab<P>): string {
  return buildHref(page, { ...requireSpec(page).read(queryOf(page, hash)), tab });
}
