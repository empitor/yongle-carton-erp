// 批量导入窗一份份导入的那段（batch-import.ts）：前面导入成了的算同一批，后面的先带着它们重新预览再按新预览导入。
// 纯逻辑，预览和导入换成记账的替身，不发请求。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importBatch, type BatchOutcome } from '../web/batch-import.js';

/** 替身预览：只用到识别版本和一个能认出是哪份的摘要 */
const previewOf = (id: string, revision: number, tag: string) => ({
  previewDigest: id + ':' + tag,
  plan: { source: { revision } },
});
type Preview = ReturnType<typeof previewOf>;
const summary = (o: BatchOutcome<Preview>) => ('receipt' in o ? o.receipt.orderNumber : o.error);

function recorder(fail: string[] = []) {
  const calls: string[] = [];
  return {
    calls,
    send: {
      preview: async (id: string, revision: number, batch: string[]) => {
        calls.push(`预览 ${id} 版本${revision} 同批[${batch.join(',')}]`);
        return previewOf(id, revision, '重新预览');
      },
      execute: async (id: string, preview: Preview, distinct: string[], batch: string[]) => {
        calls.push(`导入 ${id} 按${preview.previewDigest} 另一个[${distinct.join(',')}] 同批[${batch.join(',')}]`);
        if (fail.includes(id)) throw new Error(id + ' 虚构失败');
        return { orderNumber: 'ZX-' + id };
      },
    },
  };
}

test('第一份按打开窗口时的预览导入；后面的先带着前面导入成了的几份重新预览，再按新预览导入', async () => {
  const r = recorder();
  const outcomes: BatchOutcome<Preview>[] = [];
  const imported = await importBatch(
    [
      { id: 'a', preview: previewOf('a', 3, '打开时'), distinct: [] },
      { id: 'b', preview: previewOf('b', 5, '打开时'), distinct: ['行1'] },
      { id: 'c', preview: previewOf('c', 7, '打开时'), distinct: [] },
    ],
    r.send,
    (o) => outcomes.push(o),
  );
  assert.deepEqual(r.calls, [
    '导入 a 按a:打开时 另一个[] 同批[]',
    '预览 b 版本5 同批[a]',
    '导入 b 按b:重新预览 另一个[行1] 同批[a]',
    '预览 c 版本7 同批[a,b]',
    '导入 c 按c:重新预览 另一个[] 同批[a,b]',
  ]);
  assert.deepEqual(imported, ['a', 'b', 'c']);
  assert.deepEqual(outcomes.map(summary), ['ZX-a', 'ZX-b', 'ZX-c']);
});

test('没导入成的不算进同一批，原因交回那一份；后面照样接着导', async () => {
  const r = recorder(['a']);
  const outcomes: BatchOutcome<Preview>[] = [];
  const imported = await importBatch(
    [
      { id: 'a', preview: previewOf('a', 3, '打开时'), distinct: [] },
      { id: 'b', preview: previewOf('b', 5, '打开时'), distinct: [] },
      { id: 'c', preview: previewOf('c', 7, '打开时'), distinct: [] },
    ],
    r.send,
    (o) => outcomes.push(o),
  );
  assert.deepEqual(r.calls, [
    '导入 a 按a:打开时 另一个[] 同批[]',
    '导入 b 按b:打开时 另一个[] 同批[]',
    '预览 c 版本7 同批[b]',
    '导入 c 按c:重新预览 另一个[] 同批[b]',
  ]);
  assert.deepEqual(imported, ['b', 'c']);
  assert.deepEqual(outcomes.map(summary), ['a 虚构失败', 'ZX-b', 'ZX-c']);
});
