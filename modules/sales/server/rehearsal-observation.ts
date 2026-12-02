import { registries } from '../../core/server/index.js';

registries.rehearsalTables.register('客户产品订单', {
  tables: {
    customers: (r) => ({ kind: 'record', module: 'customers', id: r.id }),
    customer_sites: (r) => ({ kind: 'record', module: 'customers', id: r.customer_id }),
    products: (r) => ({ kind: 'record', module: 'products', id: r.id }),
    orders: (r) => ({ kind: 'record', module: 'orders', id: r.id }),
    order_lines: (r) => ({ kind: 'record', module: 'orders', id: r.order_id }),
    product_marks: (r) => ({ kind: 'record', module: 'products', id: r.product_id }),
  },
  install(db) {
    db.exec(`
      CREATE TEMP TRIGGER card_customers_I AFTER INSERT ON main.customers
      BEGIN SELECT card_log('customers',NULL,json_object('id',NEW.id)); END;
      CREATE TEMP TRIGGER card_customers_U AFTER UPDATE ON main.customers
      BEGIN SELECT card_log('customers',json_object('id',OLD.id),json_object('id',NEW.id)); END;
      CREATE TEMP TRIGGER card_customers_D AFTER DELETE ON main.customers
      BEGIN SELECT card_log('customers',json_object('id',OLD.id),NULL); END;
      CREATE TEMP TRIGGER card_customer_sites_I AFTER INSERT ON main.customer_sites
      BEGIN SELECT card_log('customer_sites',NULL,json_object('customer_id',NEW.customer_id)); END;
      CREATE TEMP TRIGGER card_customer_sites_U AFTER UPDATE ON main.customer_sites
      BEGIN SELECT card_log('customer_sites',json_object('customer_id',OLD.customer_id),json_object('customer_id',NEW.customer_id)); END;
      CREATE TEMP TRIGGER card_customer_sites_D AFTER DELETE ON main.customer_sites
      BEGIN SELECT card_log('customer_sites',json_object('customer_id',OLD.customer_id),NULL); END;
      CREATE TEMP TRIGGER card_products_I AFTER INSERT ON main.products
      BEGIN SELECT card_log('products',NULL,json_object('id',NEW.id)); END;
      CREATE TEMP TRIGGER card_products_U AFTER UPDATE ON main.products
      BEGIN SELECT card_log('products',json_object('id',OLD.id),json_object('id',NEW.id)); END;
      CREATE TEMP TRIGGER card_products_D AFTER DELETE ON main.products
      BEGIN SELECT card_log('products',json_object('id',OLD.id),NULL); END;
      CREATE TEMP TRIGGER card_orders_I AFTER INSERT ON main.orders
      BEGIN SELECT card_log('orders',NULL,json_object('id',NEW.id)); END;
      CREATE TEMP TRIGGER card_orders_U AFTER UPDATE ON main.orders
      BEGIN SELECT card_log('orders',json_object('id',OLD.id),json_object('id',NEW.id)); END;
      CREATE TEMP TRIGGER card_orders_D AFTER DELETE ON main.orders
      BEGIN SELECT card_log('orders',json_object('id',OLD.id),NULL); END;
      CREATE TEMP TRIGGER card_order_lines_I AFTER INSERT ON main.order_lines
      BEGIN SELECT card_log('order_lines',NULL,json_object('order_id',NEW.order_id)); END;
      CREATE TEMP TRIGGER card_order_lines_U AFTER UPDATE ON main.order_lines
      BEGIN SELECT card_log('order_lines',json_object('order_id',OLD.order_id),json_object('order_id',NEW.order_id)); END;
      CREATE TEMP TRIGGER card_order_lines_D AFTER DELETE ON main.order_lines
      BEGIN SELECT card_log('order_lines',json_object('order_id',OLD.order_id),NULL); END;
      CREATE TEMP TRIGGER card_product_marks_I AFTER INSERT ON main.product_marks
      BEGIN SELECT card_log('product_marks',NULL,json_object('product_id',NEW.product_id)); END;
      CREATE TEMP TRIGGER card_product_marks_U AFTER UPDATE ON main.product_marks
      BEGIN SELECT card_log('product_marks',json_object('product_id',OLD.product_id),json_object('product_id',NEW.product_id)); END;
      CREATE TEMP TRIGGER card_product_marks_D AFTER DELETE ON main.product_marks
      BEGIN SELECT card_log('product_marks',json_object('product_id',OLD.product_id),NULL); END;
    `);
  },
});
