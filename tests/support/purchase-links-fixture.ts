import { actor } from './actor-fixture.js';
import { businessBase } from './business-base-fixture.js';

/** 两张虚构订单、一种纸板；采购单不挂单头订单，两行各给一张订单订料。 */
export function purchaseLinksFixture() {
  const base = businessBase(actor),
    { store, ops, flow } = base;
  const customer = base.customer({ name: '虚构东海电器有限公司' });
  const product = base.product({ name: '虚构电饭煲外箱', material: 'K=A', flute: 'BC' });
  const order = (deliveryDate: string) =>
    base.order(customer, [base.line(product, 500, { productName: product.name, notes: '' })], {
      orderDate: '2026-11-01',
      deliveryDate,
      notes: '',
      costs: null,
    });
  const a = order('2026-11-20'),
    b = order('2026-11-25');
  const supplier = base.supplier({ name: '虚构春芳纸板厂', contact: '', phone: '', address: '' });
  const item = base.raw({ name: '虚构纸板A', length: 1000, width: 800, dimensionUnit: 'mm', material: 'K=A', flute: 'BC' });
  const purchase = ops.savePurchase(
    {
      supplierId: supplier.id,
      customerOrderId: null,
      orderDate: '2026-11-02',
      expectedDate: null,
      status: '待订货',
      notes: '',
      lines: [
        { ...item, stockItemId: item.id, customerOrderId: a.id, quantity: '300', unitPrice: '1.2', priceBasis: 'quantity' },
        { ...item, stockItemId: item.id, customerOrderId: b.id, quantity: '200', unitPrice: '1.2', priceBasis: 'quantity' },
      ],
    },
    actor,
  );
  return { store, ops, flow, a, b, supplier, item, purchase };
}

