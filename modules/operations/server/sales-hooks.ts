import { salesRegistry } from '../../sales/server/index.js';
import { materialByOrder } from './ledger/material-progress.js';
import { syncFinishedStock } from './stock/product-stock.js';

salesRegistry.registerOperations({
  syncFinishedStock,
  materialByOrder: (store, ids) => materialByOrder(store.db, ids),
});
