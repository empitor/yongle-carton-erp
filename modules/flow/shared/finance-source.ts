import { z } from 'zod';
import { flowContentSchema } from './flow-document.js';

/*
 * 单据和财务之间约定的财务口径（纯数据形状）：财务读到的单据长什么样，每项的结构从业务的严格结构里取。
 * 财务事件快照的 doc 只存它（加上单号），读快照、生成凭证、“改了什么”、成本和发票都只读这几项。
 * 不在共用层出口：只有服务端用，财务取数经插座 flowForFinanceFacts 的 financeContract 拿（插座的类型从这里取）。
 * 转换、栏目归类和来源指纹在 modules/flow/server/documents/finance-source.ts。
 */

const delivery = flowContentSchema('delivery').shape;
const deliveryLine = delivery.lines.element.shape;
const arrival = flowContentSchema('arrival').shape;
const arrivalLine = arrival.lines.element.shape;
const arrivalItem = arrivalLine.item.shape;
const production = flowContentSchema('production').shape;

/**
 * 每种来源的财务口径。库里的单据已经补过默认值，这里取业务结构时去掉默认值（unwrap）：
 * 快照不记种类，读快照时四种合在一起读（modules/finance/server/events/source-snapshot.ts），补了默认值别的种类会多出不相干的项。
 * 盘点流水没有单据，是库存流水的几项拼成的（modules/finance-facts/server/sources.ts 的 texts）。
 */
export const financeSourceSchemas = {
  delivery: z.object({
    confirmedAt: delivery.confirmedAt,
    customerId: delivery.customerId,
    customerName: delivery.customerName,
    correctionOf: delivery.correctionOf,
    replacedBy: delivery.replacedBy,
    lines: z.array(
      z.object({
        quantity: deliveryLine.quantity,
        unit: deliveryLine.unit,
        productName: deliveryLine.productName,
        unitPriceExact: deliveryLine.unitPriceExact,
        taxMode: deliveryLine.taxMode,
        taxRate: deliveryLine.taxRate,
        stockId: deliveryLine.stockId,
        orderId: deliveryLine.orderId,
        orderLineId: deliveryLine.orderLineId,
        orderNumber: deliveryLine.orderNumber,
        productId: deliveryLine.productId,
      }),
    ),
  }),
  arrival: z.object({
    reference: arrival.reference.unwrap(),
    confirmedAt: arrival.confirmedAt,
    supplierId: arrival.supplierId,
    supplierName: arrival.supplierName,
    correctionOf: arrival.correctionOf,
    correctionOfReceiptId: arrival.correctionOfReceiptId,
    replacedBy: arrival.replacedBy,
    lines: z.array(
      z.object({
        quantity: arrivalLine.quantity,
        unitPrice: arrivalLine.unitPrice.unwrap(),
        priceBasis: arrivalLine.priceBasis.unwrap(),
        stockId: arrivalLine.stockId.unwrap(),
        purchaseLineId: arrivalLine.purchaseLineId.unwrap(),
        purchaseId: arrivalLine.purchaseId,
        purchaseNumber: arrivalLine.purchaseNumber,
        stockedQuantity: arrivalLine.stockedQuantity,
        acceptedQuantity: arrivalLine.acceptedQuantity,
        item: z.object({
          name: arrivalItem.name,
          unit: arrivalItem.unit.unwrap(),
          length: arrivalItem.length,
          width: arrivalItem.width,
          dimensionUnit: arrivalItem.dimensionUnit.unwrap(),
        }),
      }),
    ),
  }),
  production: z.object({
    confirmedAt: production.confirmedAt,
    correctionOf: production.correctionOf,
    replacedBy: production.replacedBy,
  }),
  stock: z.object({ stockId: z.number(), deltaUnits: z.number(), reason: z.string().nullable(), createdAt: z.string() }),
};
export type FinanceSourceKind = keyof typeof financeSourceSchemas;
/** 一种来源的财务口径 */
export type FinanceSource<K extends FinanceSourceKind = FinanceSourceKind> = z.output<(typeof financeSourceSchemas)[K]>;
