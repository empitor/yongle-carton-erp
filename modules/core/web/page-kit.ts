// 只有前端用的页面登记读法：页面标题和短名、按分组列页面、带页签的站内地址，经出口的 pageKit 给各模块前端和装配。
// 只经页面引擎（modules/core/shared/pages.ts）公开的登记表 pages、pageParams、pageHref 读写，不手拼地址。
import {
  isPageId,
  pageHref,
  pageParams,
  pages,
  type PageGroup,
  type PageId,
} from '../shared/index';

/** 一个页面登记的查询参数 */
type ParamsOf<P extends PageId> = ReturnType<typeof pageParams<P>>;
/** 登记了页签参数 tab 的页面 */
export type TabbedPageId = { [K in PageId]: 'tab' extends keyof ParamsOf<K> ? K : never }[PageId];
/** 有页签的页面能切到哪些页签（从页面登记的参数类型取） */
export type PageTab<P extends TabbedPageId> = NonNullable<ParamsOf<P>['tab']>;

export const pageTitle = (id: PageId): string => pages[id].title;
export const pageShortTitle = (id: PageId): string => {
  const meta = pages[id];
  return meta.short ?? meta.title;
};
/** 一个分组里的页面，按登记的先后（rank 小的在前，一样的按登记顺序） */
export const pagesInGroup = (group: PageGroup): PageId[] =>
  Object.keys(pages)
    .filter(isPageId)
    .filter((id) => pages[id].group === group)
    .sort((a, b) => pages[a].rank - pages[b].rank);

/** 保留该页已登记的其他查询参数，切换到指定页签 tab */
export function withPageTab<P extends TabbedPageId>(page: P, hash: string, tab: PageTab<P>): string {
  const id: PageId = page;
  return pageHref(id, { ...pageParams(id, hash), tab });
}
