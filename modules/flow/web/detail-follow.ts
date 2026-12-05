import { RecordKit } from '../../core/web/index';

/**
 * 详情面板的上一张、下一张（单据页、到货送货页“已归档”档，列表由服务端分页）：在这一页里就直接切；到了页边翻一页，
 * 新一页读到后选首行或末行（翻页和选首末行是 core/web 的 usePageEdge，和记录列表同一份）。眼前这张不在这一页里时不动。
 * rows 要是读到的那份（读到新的才换），不能每次渲染新建，否则翻页前就按旧的一页选了。
 */
export function usePagedSteps<R extends { id: number }>(o: {
  rows: readonly R[];
  current: number | undefined;
  page: number;
  /** 筛出来一共多少条 */
  total: number;
  setPage: (page: number) => void;
  open: (row: R) => void;
}) {
  const turn = RecordKit.usePageEdge(o.rows, o.open, { page: o.page, total: o.total, onPage: o.setPage });
  const go = (delta: number) => {
    const index = o.rows.findIndex((r) => r.id === o.current),
      next = o.rows[index + delta];
    if (index < 0) return;
    if (next) o.open(next);
    else turn(delta);
  };
  return { previous: () => go(-1), next: () => go(1) };
}
