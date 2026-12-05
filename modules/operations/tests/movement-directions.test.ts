// 库存流水的方向只在采购库存定义（shared/operations.ts 的 movementDirections）；删除归档的影响清单在共用-业务最底层引不到，
// 照抄了一份（modules/lifecycle/shared/deletion-request.ts），这里核对两边一样。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lifecycleForAssistant } from '../../lifecycle/shared/index.js';
import { movementDirections } from '../shared/operations.js';

test('删除影响清单里流水行的方向和采购库存的流水方向一样', () => {
  const shape = lifecycleForAssistant.impactRowSchema.shape;
  assert.deepEqual(shape.direction.unwrap().options, [...movementDirections]);
  assert.deepEqual(shape.removedMovements.unwrap().options, [...movementDirections, 'both']);
});
