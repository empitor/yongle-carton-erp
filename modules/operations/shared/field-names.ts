import { fieldRegistry } from '../../core/shared/index.js';

// 采购库存的栏目叫法。其他页面的栏目和引用由各自所属模块维护。
const fields = {
  supplierId: { label: '供应商' },
  stockId: { label: '库存品' },
  stockItemId: { label: '库存品' },
  expectedDate: { label: '预计到货日期', short: '预计到货' },
  priceBasis: { label: '计价方式' },
  purchaseLineId: { label: '采购明细' },
  item: { label: '纸板' },
  orderBatchId: { label: '订货单' },
} as const;

type FieldDefinitions = typeof fields;
declare global {
  interface ErpFieldDefinitions extends FieldDefinitions {}
}

fieldRegistry.register({
  fields,
  records: {
    suppliers: {},
    stock_items: {},
    purchases: {
      fields: { orderDate: { label: '采购日期' } },
      lines: { quantity: { label: '订货数量', short: '订货' } },
    },
  },
  nested: {
    'item.name': { label: '纸板名称' },
    'item.notes': { label: '纸板备注' },
  },
});
