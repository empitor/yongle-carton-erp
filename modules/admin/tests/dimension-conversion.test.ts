// 数据管理命令改产品、库存品的尺寸单位（modules/admin/server/dimension-conversion.ts，页面和助手的 management.execute 同一条）：
// 助手发来的默认按原单位换算长宽高，写明 relabel 的只改标签；页面发来的只改标签，带 dimensionPolicy 回 400；
// 补丁里写了的那一边照写不换算；原单位不知道就拒绝，不猜。内存库、虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { businessBase } from '../../../tests/support/business-base-fixture.js';
import { command, owner } from '../../../tests/support/data-management-fixture.js';
import { salesWrites } from '../../../tests/support/sales-writes.js';
import { DataManagementService } from '../server/data-management-service.js';
import { convertedPatches, convertsDimensions } from '../server/dimension-conversion.js';

function products() {
  const who = owner(),
    base = businessBase(who),
    service = new DataManagementService(base.store);
  const make = (name: string, dimensionUnit = 'cm') => base.product({ name, length: 30, width: 20, height: 10, dimensionUnit });
  const sizes = (id: number) => {
    const p = salesWrites(base.store).products().find((x) => x.id === id);
    return p && [p.length, p.width, p.height, p.dimensionUnit];
  };
  return { who, base, service, make, sizes };
}

test('哪些命令要换算：助手发来的改产品、库存品的尺寸单位，没写明只改标签的；页面发来的不换算', () => {
  const update = { module: 'products', action: 'update', items: [{ id: 1 }], patch: { dimensionUnit: 'mm' } };
  assert.equal(convertsDimensions(update, 'management-assistant'), true);
  assert.equal(convertsDimensions(update, 'management-ui'), false);
  assert.equal(convertsDimensions({ ...update, dimensionPolicy: 'convert' }, 'management-ui'), false);
  assert.equal(convertsDimensions({ ...update, dimensionPolicy: 'relabel' }, 'management-assistant'), false);
  assert.equal(convertsDimensions({ ...update, module: 'stock_items' }, 'management-assistant'), true);
  assert.equal(convertsDimensions({ ...update, module: 'customers' }, 'management-assistant'), false);
  assert.equal(convertsDimensions({ ...update, patch: { notes: '虚构' } }, 'management-assistant'), false);
  assert.equal(convertsDimensions({ ...update, action: 'create', items: [] }, 'management-assistant'), false);
});

test('换算按每条的原单位，补丁里写了的那一边照写；原单位不知道就拒绝', () => {
  const records = new Map([
    [1, { record: { id: 1, length: 30, width: 20, height: null, dimensionUnit: 'cm' } }],
    [2, { record: { id: 2, length: 1, width: 2, height: 3, dimensionUnit: '虚构单位' } }],
  ]);
  const one = { module: 'products', action: 'update', items: [{ id: 1 }], patch: { dimensionUnit: 'mm', width: 5 } };
  assert.deepEqual(convertedPatches(one, records), { 1: { length: 300, height: null } });
  assert.throws(() => convertedPatches({ ...one, items: [{ id: 2 }] }, records), /原尺寸单位未知，不能猜测换算/);
  assert.throws(() => convertedPatches({ ...one, items: [{ id: 3 }] }, records), /原尺寸单位未知，不能猜测换算/);
});

test('数据管理命令：助手发来的按原单位换算，页面发来的只改标签，页面带 dimensionPolicy 回 400（和以前一样拒收）', () => {
  const { who, base, service, make, sizes } = products();
  try {
    const a = make('虚构助手换算纸箱'),
      b = make('虚构页面标签纸箱'),
      c = make('虚构页面换算纸箱');
    service.execute(command('products', 'update', [a], { dimensionUnit: 'mm' }), who, 'b', 'management-assistant');
    assert.deepEqual(sizes(a.id), [300, 200, 100, 'mm']);
    service.execute(command('products', 'update', [b], { dimensionUnit: 'mm' }), who, 'b', 'management-ui');
    assert.deepEqual(sizes(b.id), [30, 20, 10, 'mm']);
    assert.throws(
      () => service.execute({ ...command('products', 'update', [c], { dimensionUnit: 'mm' }), dimensionPolicy: 'convert' }, who, 'b', 'management-ui'),
      (e: unknown) => e instanceof z.ZodError,
    );
    assert.deepEqual(sizes(c.id), [30, 20, 10, 'cm'], '页面带了也不换算、不改');
  } finally {
    base.store.close();
  }
});
