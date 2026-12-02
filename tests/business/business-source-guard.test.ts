// 业务保存入口（modules/sales/server/save-record.ts）只收人工来源、带确认凭据的助手来源和事务内正式导入：没有凭据的助手来源直接写客户、产品、订单一律拒绝，伪造人工来源也不行。内存库。
import '../../modules/flow/server/index.js';
import { sales, saveBusinessRecord } from '../../modules/sales/server/index.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppError, Store } from '../../modules/core/server/index.js';

const forbidden = (e: unknown) => e instanceof AppError && e.status === 403;

test('助手来源没有确认凭据时业务服务拒绝写入，模型伪造人工来源也不能改变上下文', () => {
  const store = new Store(':memory:');
  try {
    for (const source of ['reviewed-assistant'] as const) {
      for (const entity of ['customers', 'products', 'orders'] as const)
        assert.throws(
          () =>
            saveBusinessRecord(
              store,
              {
                entity,
                action: 'create',
                input: { source: 'manual-ui', approved: true, name: '不能写入' },
              },
              // @ts-expect-error 故意省去确认凭据与 actor，验证运行时照样拒绝
              { source, operatorId: 'forged-user' },
            ),
          forbidden,
        );
      assert.throws(
        () =>
          saveBusinessRecord(
            store,
            { entity: 'customers', action: 'update', id: 1, input: {} },
            // @ts-expect-error 故意省去确认凭据与 actor，验证运行时照样拒绝
            { source, operatorId: null },
          ),
        forbidden,
      );
    }
    assert.equal(sales(store).customers().length, 0);
    assert.equal(sales(store).products().length, 0);
    assert.equal(sales(store).orders().length, 0);
    saveBusinessRecord(
      store,
      {
        entity: 'customers',
        action: 'create',
        input: { name: '人工虚构客户', contact: '', phone: '', address: '', notes: '' },
      },
      { source: 'manual-ui', operatorId: null },
    );
    assert.equal(sales(store).customers().length, 1);
  } finally {
    store.close();
  }
});