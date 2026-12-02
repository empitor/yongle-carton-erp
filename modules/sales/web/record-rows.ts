import type { Customer, TrackedOrder, Product } from '../shared/index.js';
import { centsText, displayAmount } from '../../core/shared/index';

type MaybeListed<T> = T & { archived?: boolean };
export type RecordRowOf = {
  orders: MaybeListed<TrackedOrder>;
  customers: MaybeListed<Customer>;
  products: MaybeListed<Product> & { orderedCustomers?: string[] };
};


export function orderAmount(row: Pick<TrackedOrder, 'totalAmountExact' | 'totalCents'>) {
  return row.totalAmountExact ? displayAmount(row.totalAmountExact) : centsText(row.totalCents);
}
