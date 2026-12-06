// 插座 operationsForApp 的验收测试（插座在 modules/operations/server/sockets/operations-for-app.ts）：只经出口拿插座值。
// 装配把 router 挂在 /api 下：读接口不用账号也答，写接口没有账号体系时拒绝。虚构数据，内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import express, { type NextFunction, type Request, type Response } from 'express';
import { AppError } from '../../../core/server/index.js';
import { errorMessage } from '../../../core/shared/index.js';
import { operationsForApp } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';
import { listen } from '../../../../tests/support/http-fixture.js';

test('采购库存的接口：挂上就能读供应商；没有账号体系时新建供应商被拒', async () => {
  const base = businessBase(actor);
  base.supplier({ name: '虚构纸板供应商' });
  const app = express();
  app.use(express.json());
  app.use('/api', operationsForApp.router(base.store));
  app.use((e: unknown, _req: Request, res: Response, _next: NextFunction) => {
    res.status(e instanceof AppError ? e.status : 500).json({ message: errorMessage(e) });
  });
  const server = await listen(app);
  try {
    const list = await fetch(server.api + '/suppliers');
    assert.equal(list.status, 200);
    assert.match(await list.text(), /虚构纸板供应商/);
    const create = await fetch(server.api + '/suppliers', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: '虚构新供应商' }),
    });
    assert.equal(create.status, 403);
  } finally {
    await server.close();
    base.store.close();
  }
});
