import { rows, type Rows } from '../schema/rows.js';
import type { z } from 'zod';
import { priceFromE4 } from '../../core/shared/index.js';
import { productSchema, type Customer, type CustomerInput, type CustomerSite, type Order, type OrderInput, type Product, type ProductInput } from '../shared/index.js';
import { ConflictError, inSavepoint, many, one, type Store } from '../../core/server/index.js';
import { customerSites, initialCustomerSites, planCustomerSites, replaceCustomerSites } from './customer-sites.js';
import { orderViews, saveOrder } from './orders.js';
import { assertNewProductAllowed } from './duplicate-records.js';
import { moveProductsWithOrder, productsOnlyInOrder, saveProductRecord } from './products.js';
import { existingRecord, given, readBack } from './record-fields.js';
import type { OrderEditCheck } from './sockets/sales-registry.js';

/** 客户：库里的一行 → 接口里的客户档案 */
const customerView = (r: Rows['customers'], sites: CustomerSite[] = []): Customer => ({
  id: r.id, name: r.name, contact: r.contact, phone: r.phone, address: r.address,
  notes: r.notes, version: r.version, createdAt: r.created_at, updatedAt: r.updated_at,
  sites,
});

/** 产品的一行：尺寸单位只有 mm、cm（建表有 CHECK），按产品录入规则的同一个取值校验，附带所属客户名称 */
const productRow = rows.products.extend({
  dimension_unit: productSchema.shape.dimensionUnit.unwrap(),
  customer_name: rows.customers.shape.name.nullable(),
});
/**
 * 产品：库里的一行 → 接口里的产品。参考单价库里只存一份 price_e4（万分之一元的整数，没定价是 NULL），
 * price_cents 是由它算出来的列。没给过的单位原文、客户料号、所属客户、附属关系库里是 NULL，读出来不带这个键。
 */
function productView(r: z.output<typeof productRow>): Product {
  return {
    id: r.id,
    name: r.name,
    length: r.length,
    width: r.width,
    height: r.height,
    dimensionUnit: r.dimension_unit,
    ...given('dimensionUnitRaw', r.dimension_unit_raw),
    material: r.material,
    flute: r.flute,
    requirements: r.requirements,
    ...given('customerProductCode', r.customer_product_code),
    ...given('customerId', r.customer_id),
    ...given('customerName', r.customer_name),
    ...given('parentProductId', r.parent_product_id),
    // 没定价：分给 0，不带 priceExact；0 元是 priceExact='0.0000'
    priceCents: r.price_cents ?? 0,
    ...(r.price_e4 === null ? {} : { priceExact: priceFromE4(r.price_e4) }),
    version: r.version,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}
/** 按编号筛（ids 给了才筛）：编号作为 JSON 数组绑定 */
const idFilter = (ids: readonly number[] | undefined, column = 'id') =>
  ids ? ` WHERE ${column} IN (SELECT value FROM json_each(?))` : '';
const idParams = (ids: readonly number[] | undefined) => (ids ? [JSON.stringify(ids)] : []);
class SalesRecords {
  constructor(private readonly store: Store) {}

  private get db() {
    return this.store.db;
  }
  customers(includeArchived = false, ids?: readonly number[]): Customer[] {
    const archived = includeArchived ? null : this.store.archivedIds('customers');
    const records = many(this.db, rows.customers, 'SELECT * FROM customers' + idFilter(ids) + ' ORDER BY id DESC', ...idParams(ids))
      .filter((r) => !archived?.has(r.id));
    const sites = customerSites(this.store, records.map((r) => r.id));
    return records.map((r) => customerView(r, sites.get(r.id)));
  }
  products(includeArchived = false, ids?: readonly number[]): Product[] {
    const archived = includeArchived ? null : this.store.archivedIds('products');
    return many(
      this.db,
      productRow,
      'SELECT p.*,c.name AS customer_name FROM products p LEFT JOIN customers c ON c.id=p.customer_id' +
        idFilter(ids, 'p.id') +
        ' ORDER BY p.id DESC',
      ...idParams(ids),
    )
      .filter((r) => !archived?.has(r.id))
      .map(productView);
  }
  customer(id: number, includeArchived = false): Customer | undefined {
    if (!includeArchived && this.store.archived('customers', id)) return undefined;
    const row = one(this.db, rows.customers, 'SELECT * FROM customers WHERE id=?', id);
    return row && customerView(row, customerSites(this.store, [id]).get(id));
  }
  product(id: number, includeArchived = false): Product | undefined {
    if (!includeArchived && this.store.archived('products', id)) return undefined;
    const row = one(
      this.db,
      productRow,
      'SELECT p.*,c.name AS customer_name FROM products p LEFT JOIN customers c ON c.id=p.customer_id WHERE p.id=?',
      id,
    );
    return row && productView(row);
  }
  /** 这张订单上订单明细只在这张订单里的产品编号（编辑窗换客户时据此提示哪些产品跟着走，规则见 products.ts） */
  soleProductIds(order: Pick<Order, 'id' | 'lines'>): number[] {
    return [...productsOnlyInOrder(this.db, order.id, order.lines.map((l) => l.productId))];
  }
  /** 普通订单视图（订单头和明细，见 orders.ts） */
  orders(includeArchived = false): Order[] {
    return orderViews(this.store, undefined, includeArchived);
  }
  /** 按编号批量查订单号和客户名；现名缺失时保留订单上的名称快照。 */
  orderLabels(ids: readonly number[]) {
    if (!ids.length) return new Map<number, { id: number; number: string; customerName: string }>();
    const labels = many(
      this.db,
      rows.orders.pick({ id: true, number: true, customer_name: true }),
      'SELECT o.id,o.number,COALESCE(c.name,o.customer_name) AS customer_name' +
        ' FROM orders o LEFT JOIN customers c ON c.id=o.customer_id' + idFilter(ids, 'o.id'),
      ...idParams(ids),
    );
    return new Map(labels.map((r) => [r.id, { id: r.id, number: r.number, customerName: r.customer_name }]));
  }
  ordersByIds(ids: readonly number[], includeArchived = false): Order[] {
    return ids.length ? orderViews(this.store, ids, includeArchived) : [];
  }
  order(id: number, includeArchived = false): Order | undefined {
    return orderViews(this.store, id, includeArchived)[0];
  }
}

/** 按业务库取客户、产品和订单的读取入口。 */
export const sales = (store: Store) => new SalesRecords(store);

export function createCustomer(store: Store, v: CustomerInput) {
  const sites = planCustomerSites(initialCustomerSites(v), []);
  return inSavepoint(store.db, () => {
    const now = new Date().toISOString();
    const id = Number(store.db
      .prepare('INSERT INTO customers(name,contact,phone,address,notes,created_at,updated_at) VALUES(?,?,?,?,?,?,?)')
      .run(v.name, v.contact, v.phone, v.address, v.notes, now, now).lastInsertRowid);
    replaceCustomerSites(store, id, sites, now);
    return readBack(sales(store).customer(id), '客户');
  });
}

/** 调用方持有保存点，已核对待送货单并解除历史送货单对移除厂区的引用。 */
export function updateCustomer(
  store: Store,
  v: CustomerInput,
  target: { id: number; version: number; includeArchived?: boolean },
  sites: ReturnType<typeof planCustomerSites> | undefined,
) {
  const { id, version, includeArchived } = target;
  const now = new Date().toISOString();
  const r = store.db
    .prepare(
      'UPDATE customers SET name=?,contact=?,phone=?,address=?,notes=?,updated_at=?,version=version+1 WHERE id=? AND version=?',
    )
    .run(v.name, v.contact, v.phone, v.address, v.notes, now, id, version);
  if (!r.changes) throw new ConflictError();
  if (sites) replaceCustomerSites(store, id, sites, now);
  return readBack(sales(store).customer(id, includeArchived), '客户');
}

function recordSaveContext(store: Store) {
  const records = sales(store);
  return {
    db: store.db,
    customer: records.customer.bind(records),
    product: records.product.bind(records),
    order: records.order.bind(records),
  };
}

export function createProduct(store: Store, v: ProductInput) {
  return saveProductRecord(recordSaveContext(store), v, { existing: undefined, includeArchived: false });
}

/** 调用方持有保存点，并在同一个保存点同步成品库存。 */
export function updateProduct(store: Store, v: ProductInput, id: number, version: number, includeArchived = false) {
  return saveProductRecord(recordSaveContext(store), v, { existing: { id, version }, includeArchived });
}

/** 订单换客户时把只在这张订单里下过单的原客户产品改归新客户。 */
export function carryOrderProducts(
  store: Store, before: Order, next: Pick<OrderInput, 'customerId' | 'lines'>, includeArchived = false,
) {
  const assertUnique = (p: Product, customerId: number) => {
    assertNewProductAllowed(store, { ...p, customerId }, true, p.id);
  };
  return moveProductsWithOrder({ ...recordSaveContext(store), assertUnique }, before, next, includeArchived);
}

export function writeOrder(
  store: Store, v: OrderInput,
  target?: { id: number; version: number; includeArchived?: boolean; checkEdit?: OrderEditCheck },
): Order {
  return saveOrder(recordSaveContext(store), v, {
    existing: existingRecord(target?.id, target?.version),
    includeArchived: target?.includeArchived,
    checkEdit: target?.checkEdit,
  });
}

/** 单据流转按有效单据算出订单状态后写回。 */
export function setDerivedOrderStatus(store: Store, id: number, status: string) {
  store.db.prepare('UPDATE orders SET status=?,version=version+1,updated_at=? WHERE id=?')
    .run(status, new Date().toISOString(), id);
}

/**
 * 管理员维护后按明细重算订单合计，只改对不上的。
 * 和 precisionTotal 同一个算式：Σ 数量 × 万分之一元单价，四舍五入到分。
 */
export function recomputeOrderTotals(store: Store) {
  const total =
    '(SELECT (COALESCE(SUM(l.unit_price_e4*l.quantity),0)+50)/100 FROM order_lines l WHERE l.order_id=orders.id)';
  store.db
    .prepare('UPDATE orders SET total_cents=' + total + ',version=version+1,updated_at=? WHERE total_cents<>' + total)
    .run(new Date().toISOString());
}
