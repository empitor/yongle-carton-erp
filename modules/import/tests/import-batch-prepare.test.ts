// 批量导入窗打开时给每份文件生成预览（batch-import.ts 的 prepareBatchFile）：右栏的自动保存客户、产品选择正在办时，
// 先等它办完再读版本，不然预览按旧版本被拒（409“识别结果已变化”）。纯逻辑，服务端换成记版本号的替身。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareBatchFile } from '../web/batch-import.js';

/** 替身服务端：一份文件的识别版本；保存选择让版本加一；预览带的版本不是最新的就按 409 拒 */
function fakeServer() {
  let revision = 3,
    saved = false;
  let release: () => void = () => {};
  const calls: string[] = [];
  /** 右栏的自动保存：发出去了、还没回来（release 后才落库，版本加一；只落一次） */
  const saving = new Promise<void>((resolve) => {
    release = () => {
      if (saved) return;
      saved = true;
      revision++;
      calls.push('保存选择 → 版本' + revision);
      resolve();
    };
  });
  return {
    calls,
    saving,
    finishSave: () => release(),
    read: async (id: string) => {
      calls.push('读 ' + id + ' 版本' + revision);
      return { revision };
    },
    preview: async (id: string, at: number) => {
      // 读版本和发预览之间，自动保存回来了
      release();
      if (at !== revision) throw Object.assign(new Error('识别结果已变化，请重新生成导入预览。'), { status: 409 });
      calls.push('预览 ' + id + ' 版本' + at);
      return { revision: at };
    },
  };
}

test('复现：不等自动保存就读版本，保存夹在读版本和发预览之间，预览被拒 409', async () => {
  const server = fakeServer();
  await assert.rejects(
    prepareBatchFile('a', { settled: async () => {}, read: server.read, preview: server.preview }),
    (e: Error & { status?: number }) => e.status === 409,
  );
});

test('先等这份文件正在办的自动保存落定，再读最新版本预览，不再 409', async () => {
  const server = fakeServer();
  const prepared = prepareBatchFile('a', { settled: () => server.saving, read: server.read, preview: server.preview });
  server.finishSave();
  assert.deepEqual(await prepared, { preview: { revision: 4 } });
  assert.deepEqual(server.calls, ['保存选择 → 版本4', '读 a 版本4', '预览 a 版本4']);
});

test('导入过的文件不生成预览，直接记成导入好的；历史导入（已永久删除可重导）照常预览', async () => {
  const previewed: string[] = [];
  const send = (imported: { orderNumber: string; historical?: boolean }) => ({
    settled: async () => {},
    read: async () => ({ revision: 1, imported }),
    preview: async (id: string) => {
      previewed.push(id);
      return 'p';
    },
  });
  assert.deepEqual(await prepareBatchFile('a', send({ orderNumber: 'ZX-1' })), { receipt: { orderNumber: 'ZX-1' } });
  assert.deepEqual(await prepareBatchFile('b', send({ orderNumber: 'ZX-2', historical: true })), { preview: 'p' });
  assert.deepEqual(previewed, ['b']);
});
