import { fieldRegistry } from '../../core/shared/index.js';

// 客户、产品、订单的栏目叫法。其他页面的栏目和引用由各自所属模块维护。
const fields = {
  name: { label: '名称' },
  contact: { label: '联系人' },
  phone: { label: '联系方式' },
  address: { label: '地址' },
  notes: { label: '备注' },
  requirements: { label: '加工要求' },
  length: { label: '长' },
  width: { label: '宽' },
  height: { label: '高' },
  dimensionUnit: { label: '尺寸单位' },
  dimensionUnitRaw: { label: '原文尺寸单位' },
  material: { label: '材质 / 配纸' },
  flute: { label: '楞型' },
  /** 材质和楞型合在一列时，材质在前 */
  materialFlute: { label: '材质 / 楞型' },
  specification: { label: '规格' },
  priceCents: { label: '参考单价', unit: '分' },
  priceExact: { label: '参考单价', unit: '元' },
  customerId: { label: '客户' },
  sites: { label: '厂区' },
  isDefault: { label: '默认厂区' },
  siteId: { label: '收货厂区' },
  siteName: { label: '收货厂区' },
  productId: { label: '产品' },
  orderDate: { label: '下单日期' },
  deliveryDate: { label: '交货日期' },
  date: { label: '日期' },
  status: { label: '状态' },
  quantity: { label: '数量' },
  unit: { label: '数量单位' },
  unitPriceCents: { label: '单价', unit: '分' },
  unitPriceExact: { label: '单价', unit: '元' },
  unitPrice: { label: '单价', unit: '元' },
  amount: { label: '金额', unit: '元' },
  productName: { label: '产品名称' },
  lines: { label: '明细' },
  kind: { label: '种类' },
  orderId: { label: '订单' },
  orderLineId: { label: '订单明细' },
  customerOrderId: { label: '关联订单' },
  orderIds: { label: '关联订单' },
  externalPurchaseOrder: { label: '客户采购单号' },
  currency: { label: '币种' },
  taxRate: { label: '税率', unit: '%' },
  taxText: { label: '原件写法' },
  taxMode: { label: '含税口径' },
  terms: { label: '合同条件' },
  roundingPolicy: { label: '金额结算' },
  customerProductCode: { label: '客户料号' },
  parentProductId: { label: '附属于' },
  supplierName: { label: '供应方' },
  costs: { label: '预估成本' },
  // 明细自己的编号：编辑窗不显示，报错时说是哪一行明细（不露“编号”）
  id: { label: '明细' },
} as const;

type FieldDefinitions = typeof fields;
declare global {
  interface ErpFieldDefinitions extends FieldDefinitions {}
}

fieldRegistry.register({
  fields,
  records: {
    customers: {},
    products: {},
    // 订单明细上可以另起的名字叫“本单名称”，和产品档案的“产品名称”分开；交期、税率按这一项说
    orders: {
      lines: {
        productName: { label: '本单名称' },
        deliveryDate: { label: '分项交期' },
        taxRate: { label: '本项税率', unit: '%' },
        taxText: { label: '本项原件写法' },
        taxMode: { label: '本项含税口径' },
      },
    },
  },
  nested: {
    'sites.name': { label: '厂区名称' },
    'costs.material': { label: '材料成本', unit: '元' },
    'costs.processing': { label: '加工成本', unit: '元' },
    'costs.waste': { label: '损耗成本', unit: '元' },
    'costs.other': { label: '其他成本', unit: '元' },
    'costs.basis': { label: '估算依据' },
  },
});

const productRef = { table: 'products', picker: 'products', history: 'products' } as const;
const orderRef = { table: 'orders', picker: 'orders', history: 'orders' } as const;
const references = {
  siteId: { table: 'customer_sites', picker: 'customerSites', history: 'customer_sites' },
  customerId: { table: 'customers', picker: 'customers', history: 'customers' },
  productId: productRef,
  parentProductId: productRef,
  orderId: orderRef,
  customerOrderId: orderRef,
  orderIds: orderRef,
  orderLineId: { table: 'order_lines', picker: 'orderLines' },
} as const;

export const salesFields = { references };
