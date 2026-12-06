import { orderDisplayStatus, salesSearch } from '../modules/sales/shared/index.js';
import { purchaseDisplay } from '../modules/operations/shared/index.js';
import { readCatalog, pageKit } from '../modules/core/web/index';
import { salesCatalogReads } from '../modules/sales/web/index';
import { operationsCatalogReads } from '../modules/operations/web/index';
import { pageHref } from '../modules/core/shared/index';

const { pageTitle } = pageKit;

/** 顶栏搜索（CommandPalette）里的一条：分组、标题、提示、去哪、能搜的字 */
export type PaletteItem = { group: string; label: string; hint?: string; target: string; keywords: string };

/** 搜索面板要读的几份档案 */
const searched = ['orders', 'customers', 'products', 'purchases', 'suppliers'] as const;
const searchReaders = { ...salesCatalogReads.catalog, ...operationsCatalogReads.catalog };
export const readSearchCatalog = () => readCatalog(searchReaders, searched);
type Searched = Awaited<ReturnType<typeof readSearchCatalog>>;

/**
 * 档案变成搜索条目：单号、名称是标题，客户、状态、联系人这些写在后面，关键词里带上能搜的字。
 * 客户、供应商按什么搜和各自的页面同一份（salesSearch.operationalSearchText）。
 */
export function catalogItems({ orders, customers, products, purchases, suppliers }: Searched): PaletteItem[] {
  return [
    ...orders.map((o) => ({
      group: pageTitle('orders'),
      label: o.number,
      hint: o.customerName + ' · ' + orderDisplayStatus(o),
      target: pageHref('orders', { order: o.id }),
      keywords: [
        o.number,
        o.customerName,
        o.externalPurchaseOrder,
        ...o.lines.map((l) => l.productName + ' ' + (l.customerProductCode || '')),
      ].join(' '),
    })),
    ...purchases.map((p) => ({
      group: pageTitle('purchases'),
      label: p.number,
      hint: p.supplierName + ' · ' + purchaseDisplay.purchaseState(p),
      target: pageHref('purchases', { record: p.id }),
      keywords: [p.number, p.supplierName, ...p.lines.map((l) => l.name)].join(' '),
    })),
    ...customers.map((c) => ({
      group: pageTitle('customers'),
      label: c.name,
      hint: c.contact || c.phone,
      target: pageHref('customers', { q: c.name }),
      keywords: salesSearch.operationalSearchText(c),
    })),
    ...products.map((p) => ({
      group: pageTitle('products'),
      label: p.name,
      hint: [p.material, p.flute].filter(Boolean).join(' / '),
      target: pageHref('products', { q: p.name }),
      keywords: [p.name, p.material, p.flute, p.customerProductCode].join(' '),
    })),
    ...suppliers.map((s) => ({
      group: pageTitle('suppliers'),
      label: s.name,
      hint: s.contact || s.phone,
      target: pageHref('suppliers', { q: s.name }),
      keywords: salesSearch.operationalSearchText(s),
    })),
  ];
}
