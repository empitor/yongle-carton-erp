import { z } from 'zod';
import { dateSchema } from '../../core/shared/index.js';
import { centsSchema, obligationKinds, requestIdSchema, versionSchema } from './finance.js';

/*
 * 财务写接口正文共用的几样规则（各块正文在 finance-bodies-<块>.ts，接口表从它推出正文类型，服务端照它校验）。
 * 正文是 JSON，编号、金额一律收数，不收文字；路径参数、查询参数里的编号由服务端 base/query.ts 的 id 转成数。
 */

/** 名称、说明这类短文字最多几个字 */
const LABEL_MAX = 200;

/** 正文里的记录编号 */
export const bodyId = z.number().int().positive();
/** 金额（分），大于 0 */
export const money = centsSchema.positive();
export const label = z.string().trim().min(1).max(LABEL_MAX);
/** 防重复的请求号 */
export const request = z.strictObject({ requestId: requestIdSchema });
/** 改一条记录：请求号加读到时的版本号 */
export const edit = request.extend({ version: versionSchema });
/** 撤销收付款、撤销核销、更正财务事件：哪天、为什么 */
export const datedReasonBody = edit.extend({ date: dateSchema, reason: label });
/** 应收还是应付 */
export const partyKind = z.enum(obligationKinds);
/** 起止日期（起不晚于止） */
export const range = z.object({ from: dateSchema, to: dateSchema }).refine((v) => v.from <= v.to);
/** 往来单位编号（往来、对账单存的是文字） */
export const partyId = z.string().trim().min(1).max(100);
/** 重做期末作业时带上页面看到的原凭证号，防止从旧页面再点一次又冲一遍 */
export const expectedVoucher = bodyId.nullable().optional();
