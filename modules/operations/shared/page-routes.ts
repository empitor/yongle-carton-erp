import { pageRegistry } from '../../core/shared/index.js';

const { flag, posInt, posInts, text, isoDate, oneOf, readDatePreset } = pageRegistry.params;
const listScopes = ['pending', 'all', 'archived'] as const;
const simpleScopes = ['all', 'archived'] as const;
const readListScope = oneOf(listScopes);
const readSimpleScope = oneOf(simpleScopes);

const readPurchases = (p: URLSearchParams) => ({
  record: posInt(p.get('record')),
  create: flag(p.get('create')),
  supplier: posInt(p.get('supplier')),
  stocks: posInts(p.get('stocks')),
  order: posInt(p.get('order')),
  products: posInts(p.get('products')),
  n: posInt(p.get('n')),
  q: text(p.get('q')),
  scope: readListScope(p.get('scope')),
  archived: flag(p.get('archived')),
  pending: flag(p.get('pending')),
  status: text(p.get('status')),
  businessStatus: text(p.get('businessStatus')),
  range: readDatePreset(p.get('range')),
  start: isoDate(p.get('start')),
  end: isoDate(p.get('end')),
});

const readSuppliers = (p: URLSearchParams) => ({
  q: text(p.get('q')),
  scope: readSimpleScope(p.get('scope')),
  archived: flag(p.get('archived')),
});

declare global {
  interface ErpPageParamRegistry {
    purchases: ReturnType<typeof readPurchases>;
    suppliers: ReturnType<typeof readSuppliers>;
  }
}

pageRegistry.register({
  purchases: { title: '采购单', group: '采购', rank: 70, read: readPurchases },
  suppliers: { title: '供应商', group: '采购', rank: 80, read: readSuppliers },
});
