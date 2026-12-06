// 交给助手的只读工具（经插座 overviewForAssistant）：经营概况（overview.get）和修改历史（history.records，在 assistant-history.ts）。
import { z } from 'zod';
import { requireSignedIn, storedData, toolKit } from '../../core/server/index.js';
import { AppError } from '../../core/server/index.js';
import { dateSchema, monthsBefore, pageHref, today } from '../../core/shared/index.js';
import { buildDashboard } from './dashboard.js';
import { periodOrders } from './period-records.js';
import { historyTools } from './assistant-history.js';
const { MONTHS_MAX } = toolKit;
const { readTool } = toolKit.makers<toolKit.ToolContext>();

/** 概览看最近几个自然月 */
const months = z.number().int().min(1).max(MONTHS_MAX);
const overviewGet = readTool(
  {
    name: 'overview.get',
    description:
      '查经营概况：问经营概况、今日总览时用。订单、采购、流水汇总，按 start/end 或 months 筛（默认最近两个自然月），实时库存和待处理不受日期限制。',
    schema: z.strictObject({
      start: dateSchema.optional(),
      end: dateSchema.optional(),
      months: months.optional(),
      allDates: z.boolean().default(false),
    }),
  },
  (ctx, f, who) => {
    requireSignedIn(who);
    if (f.allDates && (f.start || f.end || f.months)) throw new AppError('全部日期不能同时指定日期范围。');
    const range = !f.allDates && (f.months || (!f.start && !f.end)) ? { ...f, start: monthsBefore(today(), f.months || 2), end: today() } : f;
    if (range.start && range.end && range.start > range.end) throw new AppError('开始日期不能晚于结束日期。');
    // 和经营概况页同一个口径：这段时间的统计算上这段时间里已归档的订单，实时的待办用没归档的；
    // 内容读不出来的记录同样略过、待记出错记录（core 的 storedData.skipUnreadable），体检照样报出来
    return storedData.skipUnreadable(ctx.store.db, () => {
      const { rows, archivedIds } = periodOrders(ctx.store, { start: range.start, end: range.end });
      // AI 概览要工作台汇总，这里明确要求
      const dashboard = buildDashboard(ctx.store, rows, range, today(), { workbench: true, archivedOrders: archivedIds });
      return { ...dashboard, url: pageHref('dashboard') };
    });
  },
);

/** 交给助手的两条只读工具 */
export const overviewTools = [...historyTools, overviewGet];
