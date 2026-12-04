/** 其他模块建外键时引用这些档案和明细的主键。 */
export const salesSchemaReferences = {
  customer: 'customers(id)',
  site: 'customer_sites(id)',
  product: 'products(id)',
  order: 'orders(id)',
  orderLine: 'order_lines(id)',
} as const;
