import { AppError } from '../http/errors.js';

/**
 * 诊断读取函数共用的几样：时间写法、分页条数。
 * 出错记录（这个目录）和系统资料（modules/system/server/ 的运行日志、登录记录、读程序代码）都用，经 core/index.ts 交出去。
 * 只给超级管理员看的，第一步调 permissions.ts 的 requireSuperAdminAccount（看超级管理员账号，不要求开着模式）。
 */

/** 筛选用的时间统一成 ISO（UTC）；写错的报给调用方 */
export function isoTime(value: string, label: string) {
  const t = new Date(value);
  if (Number.isNaN(t.getTime())) throw new AppError(label + '的时间写法不对，请用 2026-11-13 或 2026-11-13T08:00 这样的写法。');
  return t.toISOString();
}

/** 一次给几条：没给用 size，最多 max */
export type PageSize = { size: number; max: number };
/** 出错记录、登录记录这类列表一页：默认 20 条，最多 50 */
export const RECORD_PAGE: PageSize = { size: 20, max: 50 };

/** 条数夹在 1 到 page.max 之间（没给用 page.size），跳过的条数不小于 0 */
export const pageWindow = (limit: number | undefined, offset: number | undefined, page: PageSize = RECORD_PAGE) => ({
  limit: Math.min(page.max, Math.max(1, Math.trunc(limit ?? page.size))),
  offset: Math.max(0, Math.trunc(offset ?? 0)),
});
