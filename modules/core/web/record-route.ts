import { pageIdOf, pageParams, type DatePreset } from '../shared/index';

/** 地址带来的日期筛选（pageParams 读出的 range、start、end） */
export type RouteDates = { range?: DatePreset; start?: string; end?: string };

/**
 * 地址里的日期筛选是人能手改的：写坏的日期 pageParams 已当作没写；自定义范围两头都没有合法日期时，
 * 当作没有日期筛选（去掉 range，按各页的默认范围），筛选按钮上的数和实际筛的一致。
 */
export const routeDates = ({ range, start, end }: RouteDates): RouteDates => ({
  range: range === 'custom' && !start && !end ? undefined : range,
  start,
  end,
});

type PageQuery = ReturnType<typeof pageParams>;
type KeysOf<T> = T extends unknown ? keyof T : never;
type ValueAt<T, K> = T extends unknown ? K extends keyof T ? T[K] : never : never;

/** 当前页面的查询字段由页面登记提供。未登记页面没有查询值。 */
export type RecordRoute = { [K in KeysOf<PageQuery>]?: ValueAt<PageQuery, K> };

/** 地址所在那一页的参数（pageParams）；不是登记过的页面时都当没给 */
export function recordRoute(hash = location.hash): RecordRoute {
  const page = pageIdOf(hash);
  return page ? pageParams(page, hash) : {};
}

/** 地址里要看已归档的（archived=1 或 scope=archived） */
export const archivedRoute = (hash = location.hash) => {
  const route = recordRoute(hash);
  return route.archived === true || route.scope === 'archived';
};
