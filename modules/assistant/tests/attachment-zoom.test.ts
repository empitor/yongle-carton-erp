// 附件预览的缩放（modules/assistant/web/attachment-zoom.ts）：100% 是原始尺寸，“适合窗口”宽高都放得下，
// 图片适合窗口只缩不放，PDF 放得下就放大；放大缩小一档落在 25% 的整数倍上。只算数，不画页面。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canZoom, fitScale, zoomStep } from '../web/attachment-zoom.js';

const box = { width: 800, height: 600 };

test('适合窗口：宽和高都放得下，取更紧的那一边', () => {
  assert.equal(fitScale(box, { width: 1600, height: 900 }, false), 0.5, '大图超宽：按宽缩');
  assert.equal(fitScale(box, { width: 600, height: 1200 }, false), 0.5, '长图超高：按高缩');
  assert.equal(fitScale(box, { width: 200, height: 100 }, false), 1, '小图不放大，就是原始大小');
  assert.equal(fitScale(box, { width: 595, height: 842 }, true), 600 / 842, 'PDF 竖页按高放得下');
  assert.equal(fitScale(box, { width: 200, height: 100 }, true), 4, 'PDF 小页放大到放得下');
  assert.equal(fitScale(null, { width: 1, height: 1 }, true), null, '预览区还没量出来');
  assert.equal(fitScale(box, null, true), null, '原始大小还不知道');
  assert.equal(fitScale(box, { width: 0, height: 0 }, false), null, '读不出大小的图片不算');
});

test('放大缩小一档：落在 25% 的整数倍上，最小 25%、最大 400%', () => {
  assert.equal(zoomStep(1, 1), 1.25);
  assert.equal(zoomStep(1, -1), 0.75);
  assert.equal(zoomStep(0.75, 1), 1, '整数倍上不被浮点误差多跳一档');
  assert.equal(zoomStep(0.37, 1), 0.5, '适合窗口的零头先对齐');
  assert.equal(zoomStep(0.37, -1), 0.25);
  assert.equal(zoomStep(0.1, 1), 0.25, '特大图适合窗口时不到 25%，放大一档到 25%');
  assert.equal(zoomStep(4, 1), 4);
  assert.equal(canZoom(0.25, -1), false);
  assert.equal(canZoom(0.1, -1), false, '已经比最小还小的不能再缩');
  assert.equal(canZoom(4, 1), false);
  assert.equal(canZoom(null, 1), false, '还不知道大小时不能点');
  assert.equal(canZoom(1, 1), true);
});
