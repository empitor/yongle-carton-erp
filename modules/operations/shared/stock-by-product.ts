/**
 * 按产品取成品库存品：一个产品只有一个成品库存品（数据库约束），不用在库存品列表里逐个 find；没关联产品的不算。
 * 同一个产品万一出现两条，取先出现的那条（和 find 一样）。排送货、排产和页面上按产品找成品都用它。
 */
export function stockByProduct<T extends { productId?: number | null }>(stocks: readonly T[]) {
  const map = new Map<number, T>();
  for (const stock of stocks)
    if (stock.productId != null && !map.has(stock.productId)) map.set(stock.productId, stock);
  return map;
}
