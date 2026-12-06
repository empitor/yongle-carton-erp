import { plainPrice, priceFromCents } from '../../core/shared/index';

/**
 * 产品参考单价给人看的写法（不带“元”）：产品列表和详情、产品编辑窗、订单从产品带出单价都用这一个。
 * 按全站单价写法（plainPrice：至少两位、最多四位，尾零去掉），只有分的按分换成元、不经过浮点；
 * 没定过价（没有精确单价、分是 0）的返回空，不把 0 当成价格。
 */
export function productPrice(p: { priceExact?: string | null; priceCents?: number | null }) {
  if (p.priceExact) return plainPrice(p.priceExact);
  return p.priceCents ? plainPrice(priceFromCents(p.priceCents)) : '';
}
