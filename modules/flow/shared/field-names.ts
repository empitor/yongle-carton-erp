import { fieldRegistry } from '../../core/shared/index.js';

// 单据流转的栏目叫法。其他页面的栏目和引用由各自所属模块维护。
const fields = {
  finishedStockId: { label: '入库的成品库存' },
  materials: { label: '领料' },
  issued: { label: '领用数量' },
  returned: { label: '退料数量' },
  goodQuantity: { label: '合格数量' },
  scrapQuantity: { label: '报废数量' },
  operator: { label: '机台操作' },
  reference: { label: '供应商送货单号' },
  statedArea: { label: '标注面积', unit: 'm²' },
  statedQuantity: { label: '标注张数' },
  differenceReason: { label: '差异原因' },
  taskId: { label: '生产任务' },
  sourceId: { label: '送货单原件' },
  correctionOf: { label: '更正的原单' },
  allowOverdelivery: { label: '允许超订单发货' },
  overdeliveryReason: { label: '超订单原因' },
  plannedDate: { label: '计划日期' },
  plannedTime: { label: '计划时间' },
  actualTime: { label: '实际时间' },
  acceptedQuantity: { label: '验收合格数量', short: '合格' },
  rejectedQuantity: { label: '拒收数量', short: '拒收' },
  stockedQuantity: { label: '入库数量', short: '入库' },
} as const;

type FieldDefinitions = typeof fields;
declare global {
  interface ErpFieldDefinitions extends FieldDefinitions {}
}

fieldRegistry.register({
  fields,
  records: {
    arrival: {
      fields: { date: { label: '到货日期' }, actualTime: { label: '到货时间' } },
      lines: { quantity: { label: '实到数量', short: '实到' } },
    },
    task: { fields: { date: { label: '登记日期' }, plannedDate: { label: '计划生产日期' } } },
    // 完工单备注跟着成品库存批次显示。
    production: { fields: { date: { label: '完工日期' }, notes: { label: '批次备注' } } },
    delivery: {
      fields: {
        date: { label: '送货日期' },
        actualTime: { label: '送货时间' },
        plannedDate: { label: '计划送货日期', short: '计划送货' },
        address: { label: '收货地址' },
        contact: { label: '收货联系人' },
      },
    },
  },
});
