// AI 导入上传原件（modules/import/web/workspace-api.ts 的 uploadWorkspaceFile）：回答里就有整份工作区，不再按编号读一次。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { json, stubBrowser } from '../../../tests/support/browser-fixture.js';
import { uploadWorkspaceFile } from '../web/workspace-api.js';

/** 服务端上传回答里的一份刚上传的虚构工作区（modules/import/server/workspace-store.ts 的 view） */
const workspace = {
  id: '00000000-0000-4000-8000-0000000000a1',
  revision: 0,
  fileName: '虚构订单.xlsx',
  fileHash: 'a'.repeat(64),
  size: 10,
  createdAt: '2026-11-15T00:00:00.000Z',
  parsed: { format: 'xlsx' },
  draft: null,
  mode: 'order',
  arrivalDocId: null,
  arrivalSourceId: null,
  evaluation: null,
  changes: [],
  canUndo: false,
  task: { state: 'uploaded' },
  promptVersion: 'order-虚构',
};
const file = () => new File(['虚构内容'], '虚构订单.xlsx');

test('上传成功：只发上传这一个请求，交出回答里的工作区', async () => {
  const browser = stubBrowser(() => json(201, { workspace, duplicate: true }));
  try {
    const result = await uploadWorkspaceFile('ai-token', file(), 'order');
    assert.equal(browser.calls.length, 1);
    assert.equal(browser.calls[0].url, '/api/ai/imports/upload');
    assert.deepEqual(browser.calls[0].init?.headers, {
      'Content-Type': 'application/octet-stream',
      'X-ERP-AI-Token': 'ai-token',
      'X-File-Name': encodeURIComponent('虚构订单.xlsx'),
      'X-Import-Mode': 'order',
    });
    assert.deepEqual(result, { duplicate: true, workspace });
  } finally {
    browser.restore();
  }
});

test('上传失败：说哪份文件没传上，带服务端的说明和错误编号', async () => {
  const browser = stubBrowser(() => json(413, { message: '文件超过10MB，上传已拒绝。', code: 'file-size', failureId: 'f1' }));
  try {
    await assert.rejects(uploadWorkspaceFile('ai-token', file(), 'order'), { message: '文件超过10MB，上传已拒绝。' });
    assert.equal(browser.calls.length, 1);
  } finally {
    browser.restore();
  }
});
