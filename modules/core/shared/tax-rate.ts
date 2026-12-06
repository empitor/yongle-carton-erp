/** 含税口径三项固定写法：业务与财务共用这一份单源定义。 */
export const taxModes = ['含税', '未税', '未明确'] as const;
/** 百分数最多两位小数；库里以整数万分比保存。 */
const BP_PER_PERCENT = 100;
const FULLWIDTH_ASCII_OFFSET = 0xfee0;
export const MAX_TAX_PERCENT = 100;

export const taxRateToBp = (percent: number) => Math.round(percent * BP_PER_PERCENT);
export const percentFromTaxRateBp = (bp: number) => bp / BP_PER_PERCENT;

/** 只认明确的百分数。没写百分号的小数 0 < n < 1 有歧义，保留原文交给人核对。 */
export function readTaxRate(text: string | null | undefined): number | null {
  const normalized = text
    ?.replace(/[０-９％．]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - FULLWIDTH_ASCII_OFFSET))
    .replace(/\s/g, '');
  const match = /^(\d+)(?:\.(\d{1,2}))?(%)?$/.exec(normalized ?? '');
  if (!match) return null;
  const whole = Number(match[1]), fraction = Number((match[2] ?? '').padEnd(2, '0'));
  if (whole === 0 && fraction > 0 && !match[3]) return null;
  const bp = whole * BP_PER_PERCENT + fraction;
  return bp <= MAX_TAX_PERCENT * BP_PER_PERCENT ? bp : null;
}

/**
 * 第 24 步升级把认不出的旧含税口径接在税率原话后面：另起一行，“口径：”加逐字的原写法（modules/sales/schema/upgrade-tax.ts 的 v24Text）。
 * 客户产品订单拆原话、抄进送货单（modules/sales/shared/tax-text.ts），财务认单据快照里口径的原写法都按它。
 */
export const TAX_MODE_NOTE = '口径：';

export const shownTaxRate = (rate: number | null | undefined) => rate == null ? '' : rate + '%';

