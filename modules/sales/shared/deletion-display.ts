export const salesRecordEntities = ['customers', 'products', 'orders'] as const;
const salesRecordNames = { customers: '客户', products: '产品', orders: '订单' };

const salesDeletionTables = {
  customers: { label: salesRecordNames.customers, measure: '家' },
  products: {
    label: salesRecordNames.products, measure: '个', headlineRank: 10,
    fieldNotes: { customer_id: '变成没定客户' },
  },
  orders: {
    label: salesRecordNames.orders, alarming: true, headlineRank: 30,
    keptInventoryNote: (subject: string) => '只是不再记在' + subject + '名下',
  },
  order_lines: { label: '订单明细', measure: '条', omitFromHeadline: true },
  customer_sites: { label: '厂区' },
  product_marks: { label: '唛头', measure: '个' },
  mark_files: { label: '唛头原文件', measure: '份' },
} as const;

const salesDeletionFields = {
  customer_order_id: '客户订单',
  product_id: salesRecordNames.products,
  order_id: salesRecordNames.orders,
  parent_product_id: '附属于',
  customer_id: salesRecordNames.customers,
};

const orderTable = 'orders' as const;
const orderReference = { before: '不再关联', table: orderTable } as const;
const salesFieldNotes = {
  parent_product_id: { before: '不再附属于', table: 'products' },
  customer_order_id: orderReference,
  order_id: orderReference,
  product_id: { before: '不再对应', table: 'products' },
  customer_id: { before: '不再关联', table: 'customers' },
} as const;

export const salesDeletion = {
  tables: salesDeletionTables, fields: salesDeletionFields, fieldNotes: salesFieldNotes, orderTable,
  salesRecordEntities, salesRecordNames,
};
