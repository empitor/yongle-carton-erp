// 插座 systemWebForApp 的验收测试（插座在 modules/system/web/sockets/system-web-for-app.ts）：只经 modules/system/web/index.ts 拿插座值。
// 使用说明页：说明读到以前什么都不画。只渲染，不连服务。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { systemWebForApp } from '../../web/index.js';

test('使用说明页：还没读到说明时什么都不画', () => {
  assert.equal(renderToStaticMarkup(h(systemWebForApp.GuidePage)), '');
});
