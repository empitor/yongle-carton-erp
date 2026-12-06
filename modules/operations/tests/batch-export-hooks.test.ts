// 单据导出启动时登记订货批次的来源导出，只许登记一次；采购库存取的就是登记的那一份。不碰数据库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AppError } from '../../core/server/index.js';
import { registerBatchExports, requireBatchExportHooks } from '../server/registry.js';

test('单据导出已登记过：再登记报 500，取到的还是原来那份', () => {
  const before = requireBatchExportHooks();
  const hook = () => assert.fail('重复登记覆盖了原登记');
  assert.throws(
    () => registerBatchExports({ link: hook, remove: hook }),
    (error) => error instanceof AppError && error.status === 500 && error.message === '单据导出模块已登记订货批次的来源导出。',
  );
  assert.equal(requireBatchExportHooks(), before);
});
