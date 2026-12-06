import type { Store } from '../../core/server/index.js';
import { flowForDocuments } from '../../flow/server/index.js';
import { formatStockSize } from '../../operations/shared/index.js';
import { type Customer } from '../../sales/shared/index.js';
import { type FlowDocView } from '../../flow/shared/index.js';
import { displayAmount, plainPrice } from '../../core/shared/index.js';
import { docField } from './apply-template.js';
import { joinSpecification, type RawForm } from './forms.js';
// 送货单要印的内容（只读，不写库）：单据视图加上客户、关联订单补全的字段。

type Delivery = FlowDocView<'delivery'>;
type DeliveryLine = Delivery['lines'][number];
/** 精确单价印出来至少留几位小数（1.5000 印成 1.50） */
const PRICE_MIN_DECIMALS = 2;
const UNRECORDED = '未记录';

/** 明细上记了长或宽才印尺寸 */
const lineSize = (l: DeliveryLine) => (l.length != null || l.width != null ? formatStockSize(l) : '');
/** 几行各自的值去重后连起来 */
const joinedUnique = (values: (string | undefined)[]) => [...new Set(values)].join(' / ');

/** 抬头信息：客户、地址、联系方式、关联订单、送货日期、客户采购单号 */
function deliveryFields(record: Delivery, customer: Customer | undefined, lines: DeliveryLine[]): [string, string][] {
  const confirmed = record.status === 'confirmed';
  return [
    docField('deliveryNumber', record.number),
    docField('customer', customer?.name || '历史客户'),
    // 地址、联系人、电话单据上没记就印“未记录”，不拿客户档案的顶上（客户可能有好几个收货的地方，印错了会送错）
    docField('deliveryAddress', record.address || UNRECORDED),
    docField('customerContact', [record.contact, record.phone].filter(Boolean).join(' · ') || UNRECORDED),
    docField('relatedOrders', joinedUnique(lines.map((l) => l.orderNumber))),
    docField(
      confirmed ? 'shippedDate' : 'plannedDate',
      confirmed
        ? [record.date, record.actualTime].filter(Boolean).join(' ')
        : [record.plannedDate || record.date, record.plannedTime].filter(Boolean).join(' '),
    ),
    docField(
      'customerOrderNumber',
      joinedUnique(lines.map((l) => l.externalPurchaseOrder).filter(Boolean)) || UNRECORDED,
    ),
  ];
}

/** 明细默认几列：序号、品名、规格及尺寸、单位、数量、备注 */
function deliveryRow(l: DeliveryLine, i: number) {
  return [
    String(i + 1),
    l.productName || '历史产品',
    joinSpecification(l.specification, lineSize(l)),
    l.unit || UNRECORDED,
    l.quantity,
    l.notes || '',
  ];
}

/** 金额：是十进制数就按金额写法印，不是的原样印 */
function amountText(l: DeliveryLine) {
  const value = l.amountExact || '';
  return /^-?\d+(\.\d+)?$/.test(value) ? displayAmount(value) : value || UNRECORDED;
}

/** 模板可选的列：订单号、客户采购单号、客户产品编号、单价、金额、尺寸、材质、楞型（产品没填的印空） */
function deliveryLineData(l: DeliveryLine) {
  return {
    orderNumber: l.orderNumber || '',
    customerOrderNumber: l.externalPurchaseOrder ?? '',
    productCode: l.customerProductCode ?? '',
    // 快照里的精确单价固定四位小数，印出来去掉多余尾零、至少留两位（1.5000 印成 1.50，1.2345 照印）
    unitPrice: l.unitPriceExact ? plainPrice(l.unitPriceExact, PRICE_MIN_DECIMALS) : UNRECORDED,
    amount: amountText(l),
    dimensions: lineSize(l),
    material: l.material ?? '',
    flute: l.flute ?? '',
  };
}

/** 送货单：已取消、已冲销的不能导出成有效送货单。 */
export function deliveryForm(store: Store, id: number): RawForm<'delivery'> {
  const { record, customer, lines } = flowForDocuments.deliveryForExport(store, id);
  return {
    record,
    form: {
      title: '送货单',
      number: record.number,
      draft: record.status !== 'confirmed',
      fields: deliveryFields(record, customer, lines),
      headers: ['序号', '产品名称', '规格及尺寸', '单位', '本批送货数量', '备注'],
      columnKeys: ['index', 'name', 'specification', 'unit', 'quantity', 'notes'],
      rows: lines.map(deliveryRow),
      lineData: lines.map(deliveryLineData),
      notes: record.notes,
      signatures: ['送货人签字', '收货人签字'],
    },
  };
}
