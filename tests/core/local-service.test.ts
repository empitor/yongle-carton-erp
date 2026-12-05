// 本机服务的默认端口只在 server/local-service.ts 定义；服务器上单独运行的补丁脚本不引程序代码，另抄了一份，这里核对两边一样。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_PORT } from '../../server/local-service.js';
import { patchLogic } from '../support/patch-scripts-fixture.js';

test('补丁脚本认的默认端口和程序的一样', async () => {
  assert.equal((await patchLogic()).DEFAULT_PORT, DEFAULT_PORT);
});
