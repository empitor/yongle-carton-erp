import { pageHref, pageRegistry } from '../../core/shared/index.js';
import { stockKinds } from '../../operations/shared/stock-kinds.js';
import { flowNames } from './flow-display.js';

const { flag, posInt, posInts, text, isoDate, oneOf, readDatePreset } = pageRegistry.params;
const listScopes = ['pending', 'all', 'archived'] as const;
const productionViewValues = ['production'] as const;
const onlyAll = ['all'] as const;
const onlyPending = ['pending'] as const;
const readListScope = oneOf(listScopes);
const readStockKind = oneOf(stockKinds);

const readProduction = (p: URLSearchParams) => ({
  view: oneOf(productionViewValues)(p.get('view')),
  doc: posInt(p.get('doc')),
  create: flag(p.get('create')),
  task: posInt(p.get('task')),
  order: posInt(p.get('order')),
  pending: flag(p.get('pending')),
  scope: oneOf(onlyAll)(p.get('scope')),
  date: isoDate(p.get('date')),
  archived: flag(p.get('archived')),
  edit: flag(p.get('edit')),
  review: flag(p.get('review')),
  q: text(p.get('q')),
});

const readWarehouse = (p: URLSearchParams) => ({
  kind: readStockKind(p.get('kind')),
  arrivals: flag(p.get('arrivals')),
  deliveries: flag(p.get('deliveries')),
  flow: flag(p.get('flow')),
  doc: posInt(p.get('doc')),
  record: posInt(p.get('record')),
  item: posInt(p.get('item')),
  purchase: posInt(p.get('purchase')),
  zero: flag(p.get('zero')),
  archived: flag(p.get('archived')),
  scope: readListScope(p.get('scope')),
  pending: flag(p.get('pending')),
  state: oneOf(onlyPending)(p.get('state')),
  date: isoDate(p.get('date')),
  range: readDatePreset(p.get('range')),
  start: isoDate(p.get('start')),
  end: isoDate(p.get('end')),
  q: text(p.get('q')),
  createDelivery: flag(p.get('createDelivery')),
  order: posInts(p.get('order')),
  stock: posInts(p.get('stock')),
  export: flag(p.get('export')),
  edit: flag(p.get('edit')),
  review: flag(p.get('review')),
});

declare global {
  interface ErpPageParamRegistry {
    production: ReturnType<typeof readProduction>;
    warehouse: ReturnType<typeof readWarehouse>;
  }
}

/** 单据详情的链接（单据页、仓库页、识别导入、助手、财务同一套地址） */
export function flowDocHref(kind: 'arrival' | 'task' | 'production' | 'delivery', id: number, archived?: boolean): string {
  if (kind === 'delivery') return pageHref('warehouse', { kind: 'finished', deliveries: true, doc: id, archived });
  if (kind === 'arrival') return pageHref('warehouse', { arrivals: true, doc: id, archived });
  if (kind === 'task' || kind === 'production')
    return pageHref('production', { view: kind === 'production' ? 'production' : undefined, doc: id, archived });
  throw new Error('单据种类不对。');
}

pageRegistry.register(
  {
    production: { title: '生产管理', short: '生产', group: '生产', rank: 90, read: readProduction },
    warehouse: { title: '仓储', short: '仓库', group: '仓储', rank: 100, read: readWarehouse },
  },
  {
    arrival: { name: flowNames.arrival, href: (id) => flowDocHref('arrival', id) },
    task: { name: flowNames.task, href: (id) => flowDocHref('task', id) },
    production: { name: flowNames.production, href: (id) => flowDocHref('production', id) },
    delivery: { name: flowNames.delivery, href: (id) => flowDocHref('delivery', id) },
  },
);
