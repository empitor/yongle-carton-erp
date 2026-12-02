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

/** 列表几页从地址读的参数：这些列表和骨架（useRecordPage）挂在好几页上，按地址所在那一页的登记表读 */
export type RecordRoute = RouteDates & {
  q?: string;
  scope?: string;
  archived?: boolean;
  status?: string;
  customerId?: number;
  unassigned?: boolean;
  pending?: boolean;
  kind?: string;
  zero?: boolean;
};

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
