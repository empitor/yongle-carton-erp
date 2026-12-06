import type { SalesSchemaReferences } from './sockets/sales-schema-references.js';

/** 其他模块建外键时引用这些档案和明细的主键（插座 sockets/sales-schema-references.ts）。 */
export const salesSchemaReferences: SalesSchemaReferences = {
  customer: 'customers(id)',
  site: 'customer_sites(id)',
  product: 'products(id)',
  order: 'orders(id)',
  orderLine: 'order_lines(id)',
};
