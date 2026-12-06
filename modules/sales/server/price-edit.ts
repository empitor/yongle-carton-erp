import { samePrice } from '../../core/shared/index.js';

// 改客户产品订单价格的规则：补丁的意思（priceEdit）、改产品时要盖上去的价格字段（productPricePatch）。
// 数据管理经插座 salesForAdmin 用；保存时的 chosenExact 在 record-fields.ts，两处是一套规则。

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
 * 按分存是去掉旧精确价。数据管理经插座 salesForAdmin 用。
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
