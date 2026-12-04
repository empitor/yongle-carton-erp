// 把业务模块的记录种类和展示规则交给通用删除归档，页面和服务端共用同一份装配。
import {
  flowDeletion, flowEntity, flowKinds, flowNames, flowStatus,
  recordKinds, recordNames, type FlowKind,
} from '../../modules/flow/shared/index.js';
import { registerDeletionBusiness } from '../../modules/lifecycle/shared/index.js';
import {
  movementSource, operationsDeletion, recordEntities,
  type PurchaseView, type StockItemView, type SupplierView,
} from '../../modules/operations/shared/index.js';
import { salesDeletion, type Customer, type Order, type Product } from '../../modules/sales/shared/index.js';
import { importDeletionTables } from '../../modules/import/shared/index.js';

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
        ...salesDeletion.tables, ...operationsDeletion.tables, ...flowDeletion.tables, ...importDeletionTables,
      },
      fieldNotes: { ...salesDeletion.fieldNotes, ...operationsDeletion.fieldNotes, ...flowDeletion.fieldNotes },
      recordNames,
      documentTable: flowDeletion.table,
      documentKinds: flowKinds,
      documentOrder: flowDeletion.order,
      draftStatus: flowStatus.draft,
    },
    selectionKinds: recordKinds,
    flowKinds, flowEntity, flowNames, recordNames, recordEntities,
    movementSource, movementWord: operationsDeletion.movementWord, stockWord: operationsDeletion.stockWord,
    inventoryDocuments: flowDeletion.inventoryDocuments,
  });
}

