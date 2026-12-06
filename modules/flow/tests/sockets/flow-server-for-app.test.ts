// 插座 flowServerForApp 的验收测试（插座在 modules/flow/server/sockets/flow-server-for-app.ts）：只经出口拿插座值。
// 装配把 router 挂在 /api/flow 下：单据接口都要认人，没有账号体系时读写都拒绝；地址不对的不接。虚构数据，内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import express, { type NextFunction, type Request, type Response } from 'express';
import { AppError, Store } from '../../../core/server/index.js';
import { errorMessage } from '../../../core/shared/index.js';
import { flowServerForApp } from '../../server/index.js';
import { listen } from '../../../../tests/support/http-fixture.js';

test('单据接口：挂在 /api/flow 下，没有账号体系时读单据要登录', async () => {
  const store = new Store(':memory:');
  const app = express();
  app.use(express.json());
  app.use('/api/flow', flowServerForApp.router(store));
  app.use((_req: Request, res: Response) => void res.status(404).json({ message: '接口不存在' }));
  app.use((e: unknown, _req: Request, res: Response, _next: NextFunction) => {
    res.status(e instanceof AppError ? e.status : 500).json({ message: errorMessage(e) });
  });
  const server = await listen(app);
  try {
    const list = await fetch(server.api + '/flow?kind=arrival');
    assert.equal(list.status, 401);
    assert.equal((await fetch(server.api + '/flow-unknown')).status, 404);
  } finally {
    await server.close();
    store.close();
  }
});
