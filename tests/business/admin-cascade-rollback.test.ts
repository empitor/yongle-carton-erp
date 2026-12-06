// 本机管理员改有到货的采购明细、改被到货单用着的库存品时，连带改单据（modules/flow/server/rules/maintenance-cascade.ts 的 detachPurchaseLines、
// alignStock，经 operationsForFlow.registerFlow 登记后由保存入口调用）和保存在同一个保存点：连带里出错整笔退回，
// 采购单、明细、库存品、到货单、关联表、审计、流水修订都不变。内存库、虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clerk, flowFixture, localAdmin } from '../support/flow-fixture.js';
import { orderedPurchase } from '../support/receive-fixture.js';
import { databaseSnapshot } from '../../modules/core/tests/core-support-fixture.js';
import { failFlowRefDelete } from '../../modules/flow/tests/flow-changes-fixture.js';

/** 一张已订货、已到货 400 张的采购单（到货单挂在明细上、用着 f.raw） */
function received() {
  const f = flowFixture(clerk);
  const p = orderedPurchase(f, clerk, ['1000']);
  p.receive('400', '虚构送货单-01');
  return { f, p };
}

test('本机管理员改有到货的采购明细：解除到货关联的连带出错，整笔退回，什么都没变', () => {
  const { f, p } = received();
  try {
    const cur = p.current(),
      before = databaseSnapshot(f.store);
    failFlowRefDelete(f.store); // 两种连带都先写回到货单，再删旧关联：让删关联失败，验证已经写过的单据和业务行也回滚
    assert.throws(
      () =>
        f.ops.savePurchase(
          {
            ...cur,
            status: cur.baseStatus,
            version: cur.version,
            lines: cur.lines.map((l) => ({ ...l, specification: '虚构改过的规格', length: 1200, width: 800, dimensionUnit: 'mm' })),
          },
          localAdmin(),
          cur.id,
        ),
      /虚构：删单据关联失败/,
    );
    assert.deepEqual(databaseSnapshot(f.store), before);
  } finally {
    f.store.close();
  }
});

test('本机管理员改被到货单用着的库存品：对齐单据的连带出错，整笔退回，什么都没变', () => {
  const { f } = received();
  try {
    const item = f.ops.views.items(true, f.raw.id)[0],
      before = databaseSnapshot(f.store);
    failFlowRefDelete(f.store);
    assert.throws(() => f.ops.saveItem({ ...item, name: '虚构改名的纸板', version: item.version }, localAdmin(), item.id), /虚构：删单据关联失败/);
    assert.deepEqual(databaseSnapshot(f.store), before);
  } finally {
    f.store.close();
  }
});

