import { z } from 'zod';
import { AppError } from '../../core/server/index.js';
import { samePrice } from '../../core/shared/index.js';

// 改客户产品订单价格的规则：补丁的意思（priceEdit）、改产品时要盖上去的价格字段（productPricePatch）、
// 补丁是不是整条带回来的（wholeRecordWithout）、改订单明细的单价（orderLinesPriceEdit）。
// 数据管理经记录适配（admin-records.ts）用；保存时的 chosenExact 在 record-fields.ts，两处是一套规则。

/**
 * 改价时补丁的意思（产品参考价、订单明细单价同一条规则；数据管理直接编辑、助手改记录共用）。
 * 改之前先由这里判断，再交给保存（modules/sales/server/record-fields.ts 的 chosenExact）；两处的规则是一套：
 * - 'clear'：精确价点名清空（null、空串；整条记录带回来时把这个键删掉也算，见 exactDropped），“分”没动：
 *   清空价格。产品存成没定价（NULL，不是 0 元）；订单明细单价必填，调用方拒收并提示填写单价。
 * - 'cents'：按“分”存，带回来的旧精确价作废（不然精确价优先，会把新改的分盖掉）。包括：
 *   分点名了、精确价没点名；分改了、精确价还是原来的价（写法不同、数值相同算没动）；精确价清空、分也改了。
 *   分改成 0 的产品就是没定价。
 * - 'keep'：照提交的存：精确价改了（分没动按精确价；两头都改了还对不上由 chosenExact 拒收），或都没动。
 * before 是改之前的记录（新建、新加的明细是 undefined，只会得到 'cents' 或 'keep'）。
 * exactDropped：调用方确认补丁是整条记录带回来的、只少了精确价这个键（数据管理的单条编辑）；
 * 只带改的字段的补丁（助手、批量修改）没点名精确价就是没动它，不能当清空。
 */
export type PriceEdit = 'clear' | 'cents' | 'keep';
export function priceEdit(
  patch: Record<string, unknown>,
  before: Record<string, unknown> | null | undefined,
  keys: { exact: string; cents: string },
  exactDropped = false,
): PriceEdit {
  const exactNamed = Object.hasOwn(patch, keys.exact),
    centsNamed = Object.hasOwn(patch, keys.cents),
    centsChanged = centsNamed && patch[keys.cents] !== before?.[keys.cents],
    blank = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && !v.trim());
  if (before?.[keys.exact] != null && (exactNamed ? blank(patch[keys.exact]) : exactDropped))
    return centsChanged ? 'cents' : 'clear';
  if (centsNamed && (!exactNamed || (centsChanged && samePrice(patch[keys.exact], before?.[keys.exact]))))
    return 'cents';
  return 'keep';
}

/**
 * 改产品的补丁要盖到候选记录上的价格字段（见 priceEdit）：清空价格是“分”给 0、不带精确价（存成没定价），
 * 按分存是去掉旧精确价。
 */
export function productPricePatch(
  patch: Record<string, unknown>,
  before: { priceCents?: number; priceExact?: string } | null | undefined,
  exactDropped = false,
): { priceExact?: undefined; priceCents?: number } {
  const edit = priceEdit(patch, before, { exact: 'priceExact', cents: 'priceCents' }, exactDropped);
  return edit === 'clear'
    ? { priceExact: undefined, priceCents: 0 }
    : edit === 'cents'
      ? { priceExact: undefined }
      : {};
}

/**
 * 补丁是不是整条记录带回来的、只少了 key 这一个键：数据管理的单条编辑把列表给的 input 整份改完带回来，
 * 原来有这个键、现在别的键都在、唯独它没了，就是人把它删了（当作点名清空）。只带改的字段的补丁不算。
 */
export function wholeRecordWithout(
  patch: Record<string, unknown>,
  input: Record<string, unknown> | undefined,
  key: string,
) {
  return (
    !!input &&
    Object.hasOwn(input, key) &&
    !Object.hasOwn(patch, key) &&
    Object.keys(input).every((k) => k === key || Object.hasOwn(patch, k))
  );
}
/** 一行明细：一个对象；带回来的不是对象的原样交给订单校验去拦 */
const lineObject = z.record(z.string(), z.unknown());
const withLines = z.object({ lines: z.array(lineObject) });
/** 原订单（列表给的 record）、编辑窗内容（input）里的明细；没有明细的当没有 */
const linesOf = (holder: unknown) => {
  const parsed = withLines.safeParse(holder);
  return parsed.success ? parsed.data.lines : [];
};
const textOf = (value: unknown) => (typeof value === 'string' ? value : '');
/**
 * 数据管理改订单明细的单价：每一行先按上面的 priceEdit 判断，把保存时 chosenExact
 * 会得出的结论先套用到提交的明细上，订单校验（不足一分的尾数等）就按实际要存的价格算：
 * - 按“分”存的行去掉带回来的旧精确价（分改了、精确价还是原来的）。不去掉的话尾数校验按旧精确价算，
 *   改了数量和分的明细会被误拦成“精确金额包含不足一分的尾数”；
 * - 精确价点名清空、分没动的行拒收：明细单价必填，不能清成没定价。
 * 只看原有明细（编号和产品都对得上，和 modules/sales/server/orders.ts 的 saveOrder 找原明细同一个办法）；新加的明细照提交的存。
 */
export function orderLinesPriceEdit(lines: readonly unknown[], before: unknown, input: unknown) {
  const oldLines = linesOf(before),
    oldInputs = linesOf(input);
  return lines.map((raw, i) => {
    const parsed = lineObject.safeParse(raw);
    if (!parsed.success) return raw;
    const line = parsed.data;
    const old = oldLines.find((x) => x.id === line.id && x.productId === line.productId);
    if (!old) return line;
    const oldInput = oldInputs.find((x) => x.id === line.id);
    const edit = priceEdit(
      line,
      old,
      { exact: 'unitPriceExact', cents: 'unitPriceCents' },
      wholeRecordWithout(line, oldInput, 'unitPriceExact'),
    );
    if (edit === 'clear')
      throw new AppError(
        '第' +
          (i + 1) +
          '项“' +
          (textOf(line.productName) || textOf(old.productName)) +
          '”：请填写单价。订单明细的单价不能清空，要按“单价（分）”存就把分改成新的价格。',
      );
    if (edit !== 'cents') return line;
    const rest = { ...line };
    delete rest.unitPriceExact;
    return rest;
  });
}
