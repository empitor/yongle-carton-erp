export const salesRecordEntities = ['customers', 'products', 'orders'] as const;
export const salesRecordNames = { customers: '客户', products: '产品', orders: '订单' };

const salesDeletionTables = {
  customers: { label: salesRecordNames.customers, measure: '家' },
  products: { label: salesRecordNames.products, measure: '个' },
  orders: { label: salesRecordNames.orders, alarming: true },
  order_lines: { label: '订单明细', measure: '条', omitFromHeadline: true },
  customer_sites: { label: '厂区' },
  product_marks: { label: '唛头', measure: '个' },
  mark_files: { label: '唛头原文件', measure: '份' },
};

const salesDeletionFields = {
  customer_order_id: '客户订单',
  product_id: salesRecordNames.products,
  order_id: salesRecordNames.orders,
  parent_product_id: '附属于',
  customer_id: salesRecordNames.customers,
};

export const salesDeletion = { tables: salesDeletionTables, fields: salesDeletionFields };
