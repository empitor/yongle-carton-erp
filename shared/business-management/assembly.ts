// 把业务模块的记录种类和展示规则交给通用删除归档，页面和服务端共用同一份装配。
import {
  flowDeletion, flowDocumentContent, flowDocumentSchema, flowEntity, flowKinds, flowNames, flowStatus,
  recordKinds, recordNames, type FlowKind,
} from '../../modules/flow/shared/index.js';
import { registerDeletionBusiness } from '../../modules/lifecycle/shared/index.js';
import {
  flowEntityPrefix, movementSource, operationsDeletion, recordEntities,
  type PurchaseView, type StockItemView, type SupplierView,
} from '../../modules/operations/shared/index.js';
import { salesDeletion, type Customer, type Order, type Product } from '../../modules/sales/shared/index.js';

type DocumentKinds = Record<FlowKind, unknown>;

declare module '../../modules/lifecycle/shared/record-types.js' {
  interface BusinessRecordOf {
    customers: Customer;
    products: Product;
    orders: Order;
    suppliers: SupplierView;
    purchases: PurchaseView;
    stock_items: StockItemView;
  }
  interface LifecycleDocuments extends DocumentKinds {}
}

export function assembleDeletionBusiness() {
  registerDeletionBusiness({
    display: {
      tables: {
        ...salesDeletion.tables, ...operationsDeletion.tables, ...flowDeletion.tables,
        import_executions: { label: '导入记录', measure: '条' },
        operation_requests: { internal: true },
      },
      recordNames,
      documentTable: flowDeletion.table,
      documentKinds: flowKinds,
      headlineOrder: ['products', 'stock_items', 'orders', 'purchases', 'order_batches', flowDeletion.table],
      documentOrder: flowDeletion.order,
      draftStatus: flowStatus.draft,
    },
    selectionKinds: recordKinds,
    flowKinds, flowEntity, flowNames, recordNames, recordEntities,
    flowEntityPrefix, movementSource, movementWord: operationsDeletion.movementWord, stockWord: operationsDeletion.stockWord,
    documentContentSchema: (kind: FlowKind) => flowDocumentSchema(kind).transform(flowDocumentContent),
  });
}
