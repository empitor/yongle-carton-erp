import { operationsSharedForFlow } from '../../../operations/shared/index.js';
import type { Order, Product } from '../../../sales/shared/index.js';
import { salesForFlow } from '../../../sales/server/index.js';
import type { DeliveryLine } from '../documents/base.js';
import type { StockItemRow } from '../documents/stock-window.js';

type OrderLine = Order['lines'][number];
type LineOrder = { order?: Order; line?: OrderLine };

/** 订单字段：历史快照有值时在导出里沿用；出库时从核对过的订单写入快照。 */
function orderFacts({ order, line }: LineOrder) {
  return {
    productName: line?.productName, specification: line?.specification, unit: line?.unit,
    orderNumber: order?.number, externalPurchaseOrder: order?.externalPurchaseOrder,
    customerProductCode: line?.customerProductCode,
  };
}

function materialFacts(product: Product | undefined) {
  return { material: product?.material, flute: product?.flute };
}

/** 出库时写快照。尺寸优先取库存，材料、楞型按产品，价格按订单明细。 */
export function completeDeliveryLine(
  input: DeliveryLine, target: { order: Order; line: OrderLine }, product: Product | undefined, stock: StockItemRow,
): DeliveryLine {
  const { order, line } = target;
  const dimensions = stock.length != null || stock.width != null ? stock : product;
  const lineTax = salesForFlow.orderTaxSnapshot(line), orderTax = salesForFlow.orderTaxSnapshot(order);
  return {
    ...input,
    ...orderFacts(target),
    externalPurchaseOrder: order.externalPurchaseOrder || '',
    customerProductCode: line.customerProductCode || '',
    unitPriceExact: line.unitPriceExact,
    amountExact: operationsSharedForFlow.lineMoney(input.quantity, line.unitPriceExact),
    taxRate: lineTax.taxRate ?? orderTax.taxRate,
    taxMode: lineTax.taxMode ?? orderTax.taxMode ?? '',
    productId: line.productId,
    length: dimensions?.length ?? null,
    width: dimensions?.width ?? null,
    height: dimensions?.height ?? null,
    dimensionUnit: dimensions?.dimensionUnit ?? null,
    ...materialFacts(product),
  };
}

/** 印单时沿用行上的尺寸、价格和金额；待送货才读取产品的材质、楞型。 */
export function exportLine(input: DeliveryLine, target: LineOrder, product: Product | undefined): DeliveryLine {
  const fromOrder = orderFacts(target), material = materialFacts(product);
  return {
    ...input,
    productName: input.productName || fromOrder.productName,
    specification: input.specification || fromOrder.specification,
    unit: input.unit || fromOrder.unit,
    orderNumber: input.orderNumber || fromOrder.orderNumber,
    externalPurchaseOrder: input.externalPurchaseOrder ?? fromOrder.externalPurchaseOrder,
    customerProductCode: input.customerProductCode ?? fromOrder.customerProductCode,
    material: input.material ?? material.material,
    flute: input.flute ?? material.flute,
  };
}

