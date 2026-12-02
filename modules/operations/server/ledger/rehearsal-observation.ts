import { registries } from '../../../core/server/index.js';

registries.rehearsalTables.register('采购库存', {
  tables: {
    suppliers: (r) => ({ kind: 'record', module: 'suppliers', id: r.id }),
    stock_items: (r) => ({ kind: 'record', module: 'stock_items', id: r.id }),
    purchases: (r) => ({ kind: 'record', module: 'purchases', id: r.id }),
    purchase_lines: (r) => ({ kind: 'record', module: 'purchases', id: r.purchase_id }),
    order_batches: (r) => ({ kind: 'record', module: 'order_batch', id: r.id }),
    order_batch_purchases: (r) => ({ kind: 'record', module: 'order_batch', id: r.batch_id }),
    stock_movements: (r) => ({ kind: 'quantity', id: r.item_id, units: r.delta_units }),
  },
  install(db) {
    db.exec(`
      CREATE TEMP TRIGGER card_suppliers_I AFTER INSERT ON main.suppliers
      BEGIN SELECT card_log('suppliers',NULL,json_object('id',NEW.id)); END;
      CREATE TEMP TRIGGER card_suppliers_U AFTER UPDATE ON main.suppliers
      BEGIN SELECT card_log('suppliers',json_object('id',OLD.id),json_object('id',NEW.id)); END;
      CREATE TEMP TRIGGER card_suppliers_D AFTER DELETE ON main.suppliers
      BEGIN SELECT card_log('suppliers',json_object('id',OLD.id),NULL); END;
      CREATE TEMP TRIGGER card_stock_items_I AFTER INSERT ON main.stock_items
      BEGIN SELECT card_log('stock_items',NULL,json_object('id',NEW.id)); END;
      CREATE TEMP TRIGGER card_stock_items_U AFTER UPDATE ON main.stock_items
      BEGIN SELECT card_log('stock_items',json_object('id',OLD.id),json_object('id',NEW.id)); END;
      CREATE TEMP TRIGGER card_stock_items_D AFTER DELETE ON main.stock_items
      BEGIN SELECT card_log('stock_items',json_object('id',OLD.id),NULL); END;
      CREATE TEMP TRIGGER card_purchases_I AFTER INSERT ON main.purchases
      BEGIN SELECT card_log('purchases',NULL,json_object('id',NEW.id)); END;
      CREATE TEMP TRIGGER card_purchases_U AFTER UPDATE ON main.purchases
      BEGIN SELECT card_log('purchases',json_object('id',OLD.id),json_object('id',NEW.id)); END;
      CREATE TEMP TRIGGER card_purchases_D AFTER DELETE ON main.purchases
      BEGIN SELECT card_log('purchases',json_object('id',OLD.id),NULL); END;
      CREATE TEMP TRIGGER card_purchase_lines_I AFTER INSERT ON main.purchase_lines
      BEGIN SELECT card_log('purchase_lines',NULL,json_object('purchase_id',NEW.purchase_id)); END;
      CREATE TEMP TRIGGER card_purchase_lines_U AFTER UPDATE ON main.purchase_lines
      BEGIN SELECT card_log('purchase_lines',json_object('purchase_id',OLD.purchase_id),json_object('purchase_id',NEW.purchase_id)); END;
      CREATE TEMP TRIGGER card_purchase_lines_D AFTER DELETE ON main.purchase_lines
      BEGIN SELECT card_log('purchase_lines',json_object('purchase_id',OLD.purchase_id),NULL); END;
      CREATE TEMP TRIGGER card_order_batches_I AFTER INSERT ON main.order_batches
      BEGIN SELECT card_log('order_batches',NULL,json_object('id',NEW.id)); END;
      CREATE TEMP TRIGGER card_order_batches_U AFTER UPDATE ON main.order_batches
      BEGIN SELECT card_log('order_batches',json_object('id',OLD.id),json_object('id',NEW.id)); END;
      CREATE TEMP TRIGGER card_order_batches_D AFTER DELETE ON main.order_batches
      BEGIN SELECT card_log('order_batches',json_object('id',OLD.id),NULL); END;
      CREATE TEMP TRIGGER card_order_batch_purchases_I AFTER INSERT ON main.order_batch_purchases
      BEGIN SELECT card_log('order_batch_purchases',NULL,json_object('batch_id',NEW.batch_id)); END;
      CREATE TEMP TRIGGER card_order_batch_purchases_U AFTER UPDATE ON main.order_batch_purchases
      BEGIN SELECT card_log('order_batch_purchases',json_object('batch_id',OLD.batch_id),json_object('batch_id',NEW.batch_id)); END;
      CREATE TEMP TRIGGER card_order_batch_purchases_D AFTER DELETE ON main.order_batch_purchases
      BEGIN SELECT card_log('order_batch_purchases',json_object('batch_id',OLD.batch_id),NULL); END;
      CREATE TEMP TRIGGER card_stock_movements_I AFTER INSERT ON main.stock_movements
      BEGIN SELECT card_log('stock_movements',NULL,json_object('item_id',NEW.item_id,'delta_units',NEW.delta_units)); END;
      CREATE TEMP TRIGGER card_stock_movements_U AFTER UPDATE ON main.stock_movements
      BEGIN SELECT card_log('stock_movements',json_object('item_id',OLD.item_id,'delta_units',OLD.delta_units),json_object('item_id',NEW.item_id,'delta_units',NEW.delta_units)); END;
      CREATE TEMP TRIGGER card_stock_movements_D AFTER DELETE ON main.stock_movements
      BEGIN SELECT card_log('stock_movements',json_object('item_id',OLD.item_id,'delta_units',OLD.delta_units),NULL); END;
    `);
  },
});
