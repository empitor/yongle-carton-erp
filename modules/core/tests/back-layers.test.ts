// 安卓 App 返回键按层级关窗用的弹层登记（modules/core/web/back-layers.ts）
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  afterBackLayersClosed,
  closeTopLayer,
  hasBackLayer,
  registerBackLayer,
  nextBackLayerSeq,
} from '../web/back-layers.js';

let unregister: (() => void)[] = [];

function layer(
  name: string,
  closed: string[],
  busy = false,
  place: { order?: number; abovePage?: () => boolean } = {},
) {
  const { order = nextBackLayerSeq(), abovePage = () => false } = place;
  const off = registerBackLayer({ close: () => closed.push(name), busy: () => busy, abovePage }, order);
  unregister.push(off);
  return off;
}
/** 等登记表在这一轮之后再看一眼（弹层都关了的通知要等同一轮里的开开关关走完） */
const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

afterEach(() => {
  for (const off of unregister) off();
  unregister = [];
});

test('没有弹层时什么都不关', () => {
  assert.equal(closeTopLayer(), 'none');
  assert.equal(hasBackLayer(), false);
});

test('叠了两层时一次只关最上面一层', () => {
  const closed: string[] = [];
  layer('订单详情', closed);
  layer('附属窗口', closed);
  assert.equal(closeTopLayer(), 'closed');
  assert.deepEqual(closed, ['附属窗口']);
});

test('最上面一层正在提交时留在这一层，不关也不往下关', () => {
  const closed: string[] = [];
  layer('库存详情', closed);
  layer('编辑库存', closed, true);
  assert.equal(closeTopLayer(), 'stayed');
  assert.deepEqual(closed, []);
});

test('关掉注销后的层不再算', () => {
  const closed: string[] = [];
  const off = layer('助手窗口', closed);
  off();
  assert.equal(closeTopLayer(), 'none');
});

test('弹层都关掉后通知一次；只关了其中一层不通知', async () => {
  const told: string[] = [];
  const offA = layer('详情', []),
    offB = layer('窗口', []);
  afterBackLayersClosed(() => told.push('都关了'));
  offB();
  await nextTurn();
  assert.deepEqual(told, []);
  offA();
  await nextTurn();
  assert.deepEqual(told, ['都关了']);
  layer('又一层', [])();
  await nextTurn();
  assert.deepEqual(told, ['都关了']);
});

test('同一轮里关一层又开一层（换窗口）不算都关了；取消后不再通知', async () => {
  const told: string[] = [];
  const off = layer('旧窗口', []);
  const cancel = afterBackLayersClosed(() => told.push('都关了'));
  off();
  const offNew = layer('新窗口', []);
  await nextTurn();
  assert.deepEqual(told, []);
  cancel();
  offNew();
  await nextTurn();
  assert.deepEqual(told, []);
});

test('同一次渲染挂上父子两层：渲染时父层先取号，子层的登记反而先跑，返回键也先关子层', () => {
  const closed: string[] = [];
  // useBackLayer 在渲染时取号（父组件先渲染），登记在 effect 里（子组件的 effect 先跑）
  const parent = nextBackLayerSeq(),
    child = nextBackLayerSeq();
  layer('附属窗口', closed, false, { order: child });
  layer('订单详情', closed, false, { order: parent });
  assert.equal(closeTopLayer(), 'closed');
  assert.deepEqual(closed, ['附属窗口']);
});

test('盖在页面上面的层（展开的助手）开着时，后开的页面窗口在它下面：先关助手', () => {
  const closed: string[] = [];
  layer('助手窗口', closed, false, { abovePage: () => true });
  layer('助手下面的编辑窗', closed);
  assert.equal(closeTopLayer(), 'closed');
  assert.deepEqual(closed, ['助手窗口']);
});

test('盖在页面上面的几层之间按开的先后：助手里打开的“更多”菜单（浏览器顶层）先关', () => {
  const closed: string[] = [];
  layer('助手窗口', closed, false, { abovePage: () => true });
  layer('助手下面的编辑窗', closed);
  const offMenu = layer('助手的更多菜单', closed, false, { abovePage: () => true });
  closeTopLayer();
  offMenu();
  closeTopLayer();
  assert.deepEqual(closed, ['助手的更多菜单', '助手窗口']);
});

test('盖不盖在页面上面按现在的算：助手自己的确认窗盖住助手时，按开的先后先关确认窗', () => {
  const closed: string[] = [];
  let confirming = false;
  layer('助手窗口', closed, false, { abovePage: () => !confirming });
  layer('助手的确认窗', closed);
  confirming = true;
  assert.equal(closeTopLayer(), 'closed');
  assert.deepEqual(closed, ['助手的确认窗']);
});
