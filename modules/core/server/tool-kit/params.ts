// 只管：几家工具共用的参数小件和报错、截断。只一家用的放在用它的那一家。
import { z } from 'zod';
import { AppError } from '../http/errors.js';

export const fail = (message: string): never => {
  throw new AppError(message);
};
export const positive = z.number().int().positive();
export const uuid = z.uuid();
/** 列表工具共用的分页：默认 20 条，最多 50 条；跳过的条数最多 10 万（查记录一页的条数另定，跳过的条数也是它） */
const PAGE_DEFAULT = 20;
const PAGE_MAX = 50;
export const OFFSET_MAX = 100_000;
export const paging = {
  limit: z.number().int().min(1).max(PAGE_MAX).default(PAGE_DEFAULT),
  offset: z.number().int().min(0).max(OFFSET_MAX).default(0),
};
/** 按“最近几个月”查（概览、查记录）最多几个月 */
export const MONTHS_MAX = 3;
/** 时间参数：写法交给基础核对（2026-11-13 或 2026-11-13T08:00），最短一个日期、最多 30 字 */
const TIME_MIN_CHARS = 10;
const TIME_MAX_CHARS = 30;
export const timeText = z.string().trim().min(TIME_MIN_CHARS).max(TIME_MAX_CHARS);
/** 账号名、操作叫法、章节名这类短的筛选字最多几个字 */
export const SHORT_TEXT_CHARS = 60;
/** 方案里存的交给服务的输入：一定是个对象，里面的字段仍由服务自己核对 */
export const planInput = z.record(z.string(), z.unknown());
/** 方案里存的“哪条记录 + 交给服务的输入”（确认后执行时取出来） */
export const idAndInput = z.object({ id: positive, input: planInput });
/** 给模型看的长文字截断，免得一条记录把整个回复撑爆。 */
export const clip = (text: unknown, max = 500) => {
  const s = text == null ? '' : String(text);
  return s.length > max ? s.slice(0, max) + '…（后面还有 ' + (s.length - max) + ' 字）' : s;
};
