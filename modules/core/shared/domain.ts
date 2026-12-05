import { z } from 'zod';
import { MAX_PRICE_YUAN } from './precision.js';

/** 各段文字最多几个字（客户、产品、订单、供应商录入共用；编辑窗的输入框上限也从这里取） */
const TEXT_MAX = {
  contact: 60,
  phone: 50,
  address: 300,
  /** 客户、厂区、供应商的备注 */
  notes: 1000,
  productName: 100,
  customerProductCode: 100,
  material: 100,
  flute: 50,
  requirements: 500,
  /** 订单明细的产品名称、规格、备注 */
  lineText: 2000,
  unit: 20,
  taxMode: 60,
  /**
   * 订单和明细的税率原件写法：要装得下识别原值（modules/import/shared 的 DRAFT_VALUE_MAX，2000 字）和升级第 24 步写出的最长原话
   * （0.9.x 的税率文字最多 30 字、口径最多 60 字，接成“税率\n口径：口径”最长 94 字）。改状态、数据管理读老订单也过这一条
   */
  taxText: 2000,
  terms: 4000,
};
/** YYYY-MM-DD 的长度：从 toISOString() 里截日期用 */
export const ISO_DATE_LENGTH = 10;
/** 日期文字（YYYY-MM-DD）里“月-日”从第几个字开始 */
export const MONTH_DAY_START = 'YYYY-'.length;
const text = (max = 200) => z.string().trim().max(max);
// 可选说明的null表示原件未提供；数字、对象等错误类型仍拒绝。
const blankText = (max: number) => z.preprocess((v) => (v === null ? '' : v), text(max));
export const textRules = { limits: TEXT_MAX, text, blankText };
/**
 * 要选的编号（客户、产品、订单、库存品……）：没选（null）、填了 0 或负数都报“请选择××”，
 * 不用 zod 默认的英文（Too small: expected number to be >0）。只换提示，校验和原来一样是正整数。
 * optional：可以不关联的编号（调用方自己加 nullable），填了 0 或负数时提示留空也行。
 */
export const chosenId = (what: string, optional = false) => {
  const message = optional ? '请重新选择' + what + '，不关联就留空' : '请选择' + what;
  return z.number({ error: message }).int(message).positive(message);
};
// 正则放到 7 位整数，先认出“是个数”；上限一百万元由下一步拦（和 modules/core/shared/precision.ts 的 priceUnits 同一个上限）
export const exactPriceSchema = z
  .string()
  .regex(/^(0|[1-9]\d{0,6})(\.\d{1,4})?$/, '单价最多四位小数')
  // 写成“不大于”：格式不对的（NaN）只报上一条，不再多报一条超上限
  .refine((v) => !(Number(v) > MAX_PRICE_YUAN), '单价不能超过 ' + MAX_PRICE_YUAN + ' 元');
export const dateSchema = z
  .string({ error: '请填写明确日期，不能用空值自动推断' })
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '请填写明确有效的YYYY-MM-DD日期')
  .refine((v) => {
    const d = new Date(v + 'T00:00:00Z');
    return !isNaN(d.valueOf()) && d.toISOString().slice(0, ISO_DATE_LENGTH) === v;
  }, '请输入有效日期');
/** 客户、供应商共用的联系方式字段（联系人、联系方式、地址） */
export const contactFields = {
  contact: blankText(TEXT_MAX.contact).default(''),
  phone: blankText(TEXT_MAX.phone).default(''),
  address: blankText(TEXT_MAX.address).default(''),
};
export const BUSINESS_TIME_ZONE = 'Asia/Shanghai';
/** 建一个格式器约 0.2 毫秒，逐张订单都要算今天，所以只建一次 */
const businessDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
export const today = (now = new Date()) => businessDate.format(now);
