import '../../modules/flow/server/index.js';
import '../../modules/operations/server/index.js';
import type { Store } from '../../modules/core/server/index.js';
import { sales, salesForFlow, saveBusinessRecord } from '../../modules/sales/server/index.js';
import { must } from './read-result.js';
import type { CustomerInput, OrderInput, ProductInput } from '../../modules/sales/shared/index.js';
import { derivedOrderStatuses } from '../../modules/sales/tests/sales-support-fixture.js';

const manual = { source: 'manual-ui' as const, operatorId: null };
const adminManual = { source: 'manual-ui' as const, operatorId: null, superAdminMode: true };

/** 测试造数用的销售写封装：全走唯一保存入口 saveBusinessRecord，并在单文件隔离运行时确保加载上层登记方 */
export function salesWrites(store: Store) {
  const read = sales(store);
  return Object.assign(read, {
    createCustomer(input: CustomerInput) {
      return saveBusinessRecord(store, { entity: 'customers', action: 'create', input }, manual);
    },
    updateCustomer(input: CustomerInput, id: number, version: number, includeArchived = false) {
      return saveBusinessRecord(
        store,
        { entity: 'customers', action: 'update', id, input: { ...input, version } },
        includeArchived ? adminManual : manual,
      );
    },
    createProduct(input: ProductInput & { confirmDistinct?: boolean }) {
      return saveBusinessRecord(
        store,
        { entity: 'products', action: 'create', input: { confirmDistinct: true, ...input } },
        manual,
      );
    },
    updateProduct(input: ProductInput & { confirmDistinct?: boolean }, id: number, version: number, includeArchived = false) {
      return saveBusinessRecord(
        store,
        { entity: 'products', action: 'update', id, input: { confirmDistinct: true, ...input, version } },
        includeArchived ? adminManual : manual,
      );
    },
    saveOrder(input: OrderInput, id?: number, version?: number, includeArchived = false) {
      if (id === undefined && derivedOrderStatuses.includes(input.status)) {
        const saved = saveBusinessRecord(store, { entity: 'orders', action: 'create', input: { ...input, status: '已确认' } }, manual);
        salesForFlow.setDerivedOrderStatus(store, saved.id, input.status);
        return must(read.order(saved.id, true), '刚保存的订单 ' + saved.id);
      }
      const saved = saveBusinessRecord(
        store,
        id !== undefined
          ? { entity: 'orders', action: 'update', id, input: { ...input, version } }
          : { entity: 'orders', action: 'create', input },
        includeArchived ? adminManual : manual,
      );
      return must(read.order(saved.id, true), '刚保存的订单 ' + saved.id);
    },
    recomputeOrderTotals() {
      return salesForFlow.recomputeOrderTotals(store);
    },
  });
}
