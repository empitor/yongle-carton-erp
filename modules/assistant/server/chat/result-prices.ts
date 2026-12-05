// 命令结果交给模型前，精确单价和精确金额去掉多余的 0、至少两位小数（modules/core/shared/precision.ts 的 plainPrice：
// 1.5000 → 1.50，276.5500000 → 276.55，2.7655 不变）。接口里的精确单价固定四位小数、精确金额最多七位，
// 模型照着结果说话，原样给它回复里就会说“1.5000 元”“276.5500 元”。数值不变，模型拿去再写回也是同一个数。
import { exactPriceSchema, plainPrice } from '../../../core/shared/index.js';

/** 放精确单价的键：产品参考价、订单（和送货单）明细单价；只收合法单价（非负、最多四位小数） */
const EXACT_PRICE_KEYS: readonly string[] = ['priceExact', 'unitPriceExact'];
/** 放精确金额的键：订单合计、送货明细金额；可以是负数（红字），小数位数照原样 */
const EXACT_AMOUNT_KEYS: readonly string[] = ['totalAmountExact', 'amountExact'];
const EXACT_AMOUNT = /^-?\d+(\.\d+)?$/;

const exactValue = (key: string, v: unknown): v is string =>
  (EXACT_PRICE_KEYS.includes(key) && exactPriceSchema.safeParse(v).success) ||
  (EXACT_AMOUNT_KEYS.includes(key) && typeof v === 'string' && EXACT_AMOUNT.test(v));

/**
 * 换过的一份（不改传进来的值）。结果反正要写成 JSON 交给模型，这里按 JSON 的样子走一遍（日期写成文字、undefined 去掉），
 * 只换精确单价和精确金额那几个键；不是数的文字原样留着。
 */
export function plainExactValues(value: unknown): unknown {
  const text = JSON.stringify(value);
  if (text === undefined) return value;
  return JSON.parse(text, (key, v: unknown) => (exactValue(key, v) ? plainPrice(v) : v));
}
