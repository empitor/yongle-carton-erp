import { pageRegistry } from '../../core/shared/index.js';
import { displayOrderStatuses } from './domain.js';

const { flag, posInt, posInts, text, isoDate, oneOf, readDatePreset } = pageRegistry.params;
const listScopes = ['pending', 'all', 'archived'] as const;
const simpleScopes = ['all', 'archived'] as const;
const readDisplayStatus = oneOf(displayOrderStatuses);
const readListScope = oneOf(listScopes);
const readSimpleScope = oneOf(simpleScopes);

const readOrders = (p: URLSearchParams) => ({
  order: posInt(p.get('order')),
  create: flag(p.get('create')),
  customer: posInt(p.get('customer')),
  products: posInts(p.get('products')),
  n: posInt(p.get('n')),
  q: text(p.get('q')),
  scope: readListScope(p.get('scope')),
  archived: flag(p.get('archived')),
  status: readDisplayStatus(p.get('status')),
  customerId: posInt(p.get('customerId')),
  range: readDatePreset(p.get('range')),
  start: isoDate(p.get('start')),
  end: isoDate(p.get('end')),
});

const readCustomers = (p: URLSearchParams) => ({
  record: posInt(p.get('record')),
  q: text(p.get('q')),
  scope: readSimpleScope(p.get('scope')),
  archived: flag(p.get('archived')),
});

const readProducts = (p: URLSearchParams) => ({
  record: posInt(p.get('record')),
  customerId: posInt(p.get('customerId')),
  unassigned: flag(p.get('unassigned')),
  q: text(p.get('q')),
  scope: readSimpleScope(p.get('scope')),
  archived: flag(p.get('archived')),
});

declare global {
  interface ErpPageParamRegistry {
    orders: ReturnType<typeof readOrders>;
    customers: ReturnType<typeof readCustomers>;
    products: ReturnType<typeof readProducts>;
  }
}

pageRegistry.register({
  orders: { title: '订单', group: '销售', rank: 40, read: readOrders },
  customers: { title: '客户', group: '销售', rank: 50, read: readCustomers },
  products: { title: '产品', group: '销售', rank: 60, read: readProducts },
});
