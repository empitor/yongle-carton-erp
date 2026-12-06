// 插座 importForAssistant 给助手读收件、读附件的两样：importRecords（正式导入的记录读法，收件箱的工具和识别导入的命令要它）、
// withSourceParts（几份原文件变成对话内容块：图片原图内联，表格、Word 经给的上传交出去，顺序不变，认不出的格式不外发）。
// 只经 modules/import/server/index.ts 拿插座值；上传换成记下来的替身，不连模型。虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../../../core/server/index.js';
import { importForAssistant } from '../../server/index.js';
import { docxFixture, imageFixture, xlsxFixture } from '../../../../tests/support/import-fixtures.js';

test('importRecords：没导入过的工作区不在里面，订单没有来源工作区', () => {
  const store = new Store(':memory:');
  try {
    const records = importForAssistant.importRecords(store);
    assert.equal(records.importedOrders(['no-such']).size, 0);
    assert.deepEqual(records.importSources(1), []);
  } finally {
    store.close();
  }
});

/** 记下要上传的文件，按顺序交回文件编号 */
function recordingUpload() {
  const sent: { name: string; purpose: string }[] = [];
  return {
    sent,
    ai: {
      withUploadedFiles: async <T>(
        files: { name: string; purpose: string }[],
        job: (parts: { type: 'file'; file_id: string }[], uploaded: never[]) => Promise<T>,
      ) => {
        sent.push(...files.map(({ name, purpose }) => ({ name, purpose })));
        return job(files.map((_, i) => ({ type: 'file' as const, file_id: 'uploaded-' + i })), []);
      },
    },
  };
}

test('withSourceParts：图片原图内联，表格、Word 经给的上传交出去，每份一组、顺序和传进来的一样', async () => {
  const { sent, ai } = recordingUpload();
  const parts = await importForAssistant.withSourceParts(
    ai,
    [
      { name: '虚构订单.png', data: imageFixture() },
      { name: '虚构订单.xlsx', data: xlsxFixture() },
      { name: '虚构送货单.docx', data: docxFixture() },
    ],
    async (p) => p,
  );
  assert.equal(parts.length, 3);
  const [[image], [table], [doc]] = parts;
  assert.equal(image.type, 'image_url');
  assert.match(image.type === 'image_url' ? image.image_url.url : '', /^data:image\/png;base64,/);
  assert.deepEqual([table, doc], [{ type: 'file', file_id: 'uploaded-0' }, { type: 'file', file_id: 'uploaded-1' }]);
  assert.deepEqual(sent, [
    { name: '虚构订单.xlsx', purpose: 'user_data' },
    { name: '虚构送货单.docx', purpose: 'rich_layout_recognition' },
  ]);
});

test('withSourceParts：只有图片时不上传；认不出的格式直接拒，什么都不外发', async () => {
  const { sent, ai } = recordingUpload();
  const [[only]] = await importForAssistant.withSourceParts(ai, [{ name: '虚构.jpg', data: imageFixture(true) }], async (p) => p);
  assert.equal(only.type, 'image_url');
  assert.deepEqual(sent, []);
  let ran = false;
  await assert.rejects(
    importForAssistant.withSourceParts(ai, [{ name: '虚构.txt', data: Buffer.from('虚构') }], async () => (ran = true)),
    /这种文件不能交给模型识别/,
  );
  assert.equal(ran, false);
  assert.deepEqual(sent, []);
});
