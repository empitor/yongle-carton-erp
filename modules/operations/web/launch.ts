import { pageHref } from '../../core/shared/index';


/** 新建采购单：带供应商，或带几种纸板（每种一行，张数和单价自己填）。 */
export function newPurchaseFrom({ supplierId, stockIds }: { supplierId?: number; stockIds?: number[] }) {
  location.hash = pageHref('purchases', {
    create: true,
    supplier: supplierId,
    stocks: stockIds,
    n: Date.now(),
  });
}
