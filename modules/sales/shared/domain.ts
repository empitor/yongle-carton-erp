import { z } from 'zod';
import {
  MAX_PRICE_YUAN, MAX_TAX_PERCENT, chosenId, contactFields, dateSchema, exactPriceSchema, inspectCurrency, percentFromTaxRateBp,
  precisionTotal, taxModes, taxRateToBp, textRules,
} from '../../core/shared/index.js';
import { cmLimitIssue, dimensionUnitSchema, dimensionValueSchema, withinCmLimit } from './product-details.js';

/** 订单金额怎么到分：按精确金额（不能有不足一分的尾数）、整单四舍五入到分 */
export const roundingPolicies = ['exact-cents', 'half-up-cent'] as const;
/** “金额结算”两种选法的叫法（照订单页编辑窗）：下拉按 roundingPolicies 的顺序列，报错、修改历史都用这一份 */
export const roundingPolicyLabels: Record<(typeof roundingPolicies)[number], string> = {
  'exact-cents': '精确到分，不自动舍入',
  'half-up-cent': '明确采用整单四舍五入到分',
};
export const statuses = ['待确认', '已确认', '生产中', '待发货', '已发货', '已取消'] as const;
/** 由生产任务和送货单推进，普通录入只选择待确认、已确认或已取消。 */
export const derivedOrderStatuses: readonly string[] = ['生产中', '待发货', '已发货'];
/** 页面上看到和筛选用的状态。“部分发货”不存库，由发货进度派生。 */
export const displayOrderStatuses = ['待确认', '已确认', '生产中', '待发货', '部分发货', '已发货', '已取消'] as const;
type OrderStatus = (typeof statuses)[number];
/** 不算有效订单的状态（接单、金额、送货都不算它们）；SQL 里用这份清单，代码里用 effectiveOrder */
export const uncountedOrderStatuses: readonly OrderStatus[] = ['待确认', '已取消'];
/** 订单算不算数：不是待确认、已取消 */
export const effectiveOrder = (order: { status: string }) => !uncountedOrderStatuses.some((s) => s === order.status);
/** 发完了的订单状态；SQL 里圈“还能送”的订单也用它 */
export const shippedOrderStatus: OrderStatus = '已发货';
/** 订单还能不能送（还在进行）：有效、还没发完 */
export const deliverableOrder = (order: { status: string }) => effectiveOrder(order) && order.status !== shippedOrderStatus;
/** 订单是不是已结束：已发货或已取消 */
export const closedOrder = (order: { status: string }) => order.status === shippedOrderStatus || order.status === '已取消';
export function orderDisplayStatus(order: { status: string; shippingProgress?: string }) {
  // 一万个先发了五千，剩下的不管在做还是做好了，用户要先看到“发了一半”。
  return order.shippingProgress === '部分发货' && deliverableOrder(order)
    ? '部分发货'
    : order.status;
}
/** 金额、单价的上限（分）：一百万元 */
const MAX_CENTS = MAX_PRICE_YUAN * 100;
/** 一行明细最多多少只 */
const MAX_LINE_QUANTITY = 1_000_000;
/** 一张订单最多几行明细（识别表也按它限行数） */
export const MAX_ORDER_LINES = 50;
/** 一张订单的金额上限（分）：十亿元 */
const MAX_ORDER_CENTS = 100_000_000_000;
const optionalText = (max: number) => textRules.blankText(max).optional();
/** 订单和订单明细的含税口径：下拉固定三项，存的值就是叫法（与 modules/core/shared/tax-rate.ts 的 taxModes 同一份）。 */
export const orderTaxModes = taxModes;
/**
 * 含税口径空着存 NULL（明细空着跟整单走）；填了只能是三项之一。
 */
const taxModeSchema = textRules.blankText(textRules.limits.taxMode)
  .superRefine((v, ctx) => {
    if (v && !orderTaxModes.some((m) => m === v))
      ctx.addIssue({ code: 'custom', message: '只能选' + orderTaxModes.join('、') + '（现在写的是“' + v + '”），请改选' });
  })
  .transform((v) => v || null)
  .optional();
const rateMessage = '请填写 0 到 100 之间、最多两位小数的税率';
/** 订单和明细的税率（百分数）：0 到 100、最多两位小数，存库换成万分比不丢精度 */
const taxRateSchema = z.number({ error: rateMessage }).min(0, rateMessage).max(MAX_TAX_PERCENT, rateMessage)
  .refine((rate) => percentFromTaxRateBp(taxRateToBp(rate)) === rate, rateMessage);
const orderTaxFields = {
  taxRate: taxRateSchema.nullish().describe('税率写数字，如 13 表示 13%，最多两位小数'),
  taxMode: taxModeSchema,
  taxText: textRules.text(textRules.limits.taxText).nullish(),
};
// 单位：分。提示都写中文（zod 默认的是英文）；上限 1 亿分 = 一百万元
const money = z
  .number({ error: '请填写有效金额' })
  .int('金额（分）必须是整数')
  .min(0, '金额不能小于 0')
  .max(MAX_CENTS, '金额不能超过 ' + MAX_PRICE_YUAN + ' 元');
// 精确单价可以不给（只给分时按分存）；AI正式导入仍单独要求原始单价存在。
const optionalExactPrice = z.preprocess(
  (v) =>
    v === null || (typeof v === 'string' && !v.trim())
      ? undefined
      : typeof v === 'string'
        ? v.trim()
        : v,
  exactPriceSchema.optional(),
);
const optionalDate = z.preprocess(
  (v) => (v === null || (typeof v === 'string' && !v.trim()) ? undefined : v),
  dateSchema.optional(),
);
/** 客户名称最多多少字（schema 和客户编辑窗共用） */
export const CUSTOMER_NAME_MAX = 100;
export const DEFAULT_SITE_NAME = '默认厂区';
export const customerSiteInputSchema = z.object({
  id: chosenId('厂区').optional(),
  name: textRules.text(CUSTOMER_NAME_MAX).min(1, '请填写厂区名称'),
  ...contactFields,
  isDefault: z.boolean().default(false),
  notes: textRules.blankText(textRules.limits.notes).default(''),
});
export type CustomerSiteInput = z.output<typeof customerSiteInputSchema>;
export type CustomerSite = CustomerSiteInput & { id: number };
export const blankCustomerSite = (): CustomerSiteInput => ({ name: '', contact: '', phone: '', address: '', isDefault: false, notes: '' });
export const defaultCustomerSite = (sites: readonly CustomerSite[]) => sites.find((site) => site.isDefault);

export const customerSchema = z.object({
  name: textRules.text(CUSTOMER_NAME_MAX).min(1, '请填写客户名称'),
  ...contactFields,
  notes: textRules.blankText(textRules.limits.notes).default(''),
  sites: z.array(customerSiteInputSchema).optional(),
});
export const productSchema = z
  .object({
    name: textRules.text(textRules.limits.productName).min(1, '请填写产品名称'),
    length: dimensionValueSchema,
    width: dimensionValueSchema,
    height: dimensionValueSchema,
    dimensionUnit: dimensionUnitSchema.nullable().optional(),
    dimensionUnitRaw: optionalText(100),
    material: textRules.blankText(textRules.limits.material).default(''),
    flute: textRules.blankText(textRules.limits.flute).default(''),
    requirements: textRules.blankText(textRules.limits.requirements).default(''),
    priceCents: money.default(0),
    priceExact: optionalExactPrice,
    customerProductCode: optionalText(textRules.limits.customerProductCode),
    /** 所属客户；留空是通用产品，所有客户订单都能选；填了的只给这家客户下单用 */
    customerId: chosenId('客户', true).nullable().optional(),
    /** 附属于哪个产品（比如小箱套在大箱里）。只是显示上归在一起，订单、价格、库存都各算各的；null 是取消附属 */
    parentProductId: chosenId('附属于哪个产品', true).nullable().optional(),
  })
  .refine(withinCmLimit, cmLimitIssue);
export const costSchema = z.object({
  material: money,
  processing: money,
  waste: money,
  other: money,
  basis: textRules.text(1000).min(1, '请说明估算依据'),
});
export const lineSchema = z.object({
  id: z.number().int().positive().optional(),
  productId: chosenId('产品'),
  productName: textRules.text(textRules.limits.lineText).min(1, '请填写本单名称').optional(),
  specification: textRules.blankText(textRules.limits.lineText).default(''),
  notes: optionalText(textRules.limits.lineText),
  quantity: z
    .number({ error: '请填写有效数量' })
    .int('数量必须为整数')
    .min(1, '数量必须大于零')
    .max(MAX_LINE_QUANTITY, '数量不能超过' + MAX_LINE_QUANTITY),
  // 明细单价必填：留空（null、没给）报“请填写单价”，不按 0 元存
  unitPriceCents: z
    .number({ error: '请填写单价' })
    .int('单价（分）必须是整数')
    .min(0, '单价不能小于 0')
    .max(MAX_CENTS, '单价不能超过 ' + MAX_PRICE_YUAN + ' 元'),
  unitPriceExact: optionalExactPrice,
  customerProductCode: optionalText(100),
  // 产品数量单位只有“只”（“个”、没写都按“只”）；新建或改成别的单位由订单保存拦，见 modules/core/shared/units.ts
  unit: optionalText(textRules.limits.unit),
  ...orderTaxFields,
  deliveryDate: optionalDate,
});
function checkedTotal(lines: Parameters<typeof precisionTotal>[0]) {
  try {
    return precisionTotal(lines);
  } catch {
    return null;
  }
}
/** 订单录入的字段；跨字段的核对在 orderSchema 上 */
const orderFields = z.object({
    customerId: chosenId('客户'),
    orderDate: dateSchema,
    deliveryDate: dateSchema,
    status: z.enum(statuses, { error: '请选择订单状态' }),
    notes: textRules.blankText(1000).default(''),
    lines: z.array(lineSchema).min(1, '至少要有一行明细').max(MAX_ORDER_LINES, `一张订单最多 ${MAX_ORDER_LINES} 行明细`),
    costs: costSchema.nullable().default(null),
    externalPurchaseOrder: optionalText(100),
    supplierName: optionalText(100),
    currency: z
      .preprocess(
        (v) => inspectCurrency(v).currency ?? v,
        z.literal('CNY', {
          error: '当前正式订单仅支持人民币（CNY），请核对原币种，不能自动转换外币',
        }),
      )
      .default('CNY')
      .optional(),
    ...orderTaxFields,
    terms: optionalText(textRules.limits.terms),
    roundingPolicy: z.enum(roundingPolicies, { error: '请选择金额结算' }).optional(),
  });
const applyOrderRules = <
  T extends z.ZodType<{
    orderDate: string;
    deliveryDate: string;
    lines: (Parameters<typeof precisionTotal>[0][number] & { deliveryDate?: string })[];
    roundingPolicy?: (typeof roundingPolicies)[number];
  }>,
>(
  schema: T,
) =>
  schema
    .refine((v) => v.deliveryDate >= v.orderDate, {
      message: '交货日期不能早于下单日期',
      path: ['deliveryDate'],
    })
    .superRefine((v, ctx) => {
      v.lines.forEach((l, i) => {
        if (l.deliveryDate && l.deliveryDate < v.orderDate)
          ctx.addIssue({
            code: 'custom',
            path: ['lines', i, 'deliveryDate'],
            message: '分项交期不能早于下单日期',
          });
      });
    })
    // 算不出合计（某行单价格式不对、超上限）时那一行已经报过了，这两道不再跟着多报
    .refine((v) => (checkedTotal(v.lines)?.cents ?? 0) <= MAX_ORDER_CENTS, {
      message: '订单金额超出本版本支持范围',
      path: ['lines'],
    })
    .refine(
      (v) =>
        v.roundingPolicy === 'half-up-cent' || checkedTotal(v.lines)?.hasFractionalCent !== true,
      {
        message: '精确金额包含不足一分的尾数，请在金额结算里选“' + roundingPolicyLabels['half-up-cent'] + '”',
        path: ['roundingPolicy'],
      },
    );
export const orderSchema = applyOrderRules(orderFields);
/** 识别导入计划里的订单：新客户或新产品还没入库时编号留空（null），不用假编号占位 */
const plannedLineSchema = lineSchema.extend({ productId: chosenId('产品').nullable() });
export const plannedOrderSchema = applyOrderRules(
  orderFields.extend({
    customerId: chosenId('客户').nullable(),
    lines: z
      .array(plannedLineSchema)
      .min(1, '至少要有一行明细')
      .max(MAX_ORDER_LINES, `一张订单最多 ${MAX_ORDER_LINES} 行明细`),
  }),
);

export type CustomerInput = z.infer<typeof customerSchema>;
export type ProductInput = z.infer<typeof productSchema>;
export type OrderInput = z.infer<typeof orderSchema>;
export type PlannedOrderInput = z.infer<typeof plannedOrderSchema>;
export type Cost = z.infer<typeof costSchema>;
export type Customer = Omit<CustomerInput, 'sites'> & { id: number; sites: CustomerSite[]; version: number; createdAt: string; updatedAt: string };
export type Product = ProductInput & {
  id: number;
  customerName?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
};
export const totalCost = (cost: Cost | null) =>
  cost === null ? null : cost.material + cost.processing + cost.waste + cost.other;
