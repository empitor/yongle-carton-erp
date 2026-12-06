// 一轮回复推给页面的事件只按接口表那一份（modules/assistant/shared/assistant-api.ts 的 ChatEvents）发：
// 没写推哪几种的会话（基础 toolKit.ToolConversation 默认）不能拿字符串直接调 emit；收紧的 ChatEmit 按 ChatEvents 查名字和数据；
// 业务模块的工具在插座里写的事件放不进 ChatEvents 的，拼不进助手的工具目录。
// 只查类型：对不上必须编译不过的写法用 @ts-expect-error 标着，由 npm run typecheck 守，哪天能编译了 tsc 报“没用上的 @ts-expect-error”。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { toolKit } from '../../core/server/index.js';
import type { ChatEmit, ToolDefinition } from '../server/tools/context.js';

const typeOnly = <A extends unknown[]>(_check: (...args: A) => unknown) => undefined;

test('推回复事件的类型核对只在编译时（这里只登记一条运行的测试）', () => {
  assert.equal(typeOnly(() => undefined), undefined);
});

typeOnly((conversation: toolKit.ToolConversation) => {
  // @ts-expect-error 没写推哪几种事件的会话一种也推不了
  conversation.emit('effect', { type: 'business' });
  // @ts-expect-error 名字放进变量也不行
  conversation.emit(String('draft'), { text: '' });
});

typeOnly((emit: ChatEmit) => {
  emit('effect', { type: 'business', module: 'orders' });
  emit('tool', { name: 'records.get', state: 'running', label: '查记录' });
  // @ts-expect-error ChatEvents 里没有的事件名
  emit('effects', { type: 'business' });
  // @ts-expect-error 数据和 ChatEvents 里写的对不上（命令状态没有 done）
  emit('tool', { name: 'records.get', state: 'done', label: '查记录' });
  // @ts-expect-error 少了必填的一项
  emit('draft', {});
  // @ts-expect-error 事件名放进变量绕不过去
  emit(String('draft'), { text: '' });
});

type Ctx = toolKit.ToolContext;
typeOnly(
  (
    fits: toolKit.ToolDefinition<Ctx, toolKit.InConversation<Ctx, { effect: { type: 'business'; url: string } }>>,
    odd: toolKit.ToolDefinition<Ctx, toolKit.InConversation<Ctx, { effect: { type: 'bogus' } }>>,
    unknownName: toolKit.ToolDefinition<Ctx, toolKit.InConversation<Ctx, { refresh: { url: string } }>>,
  ) => {
    const catalog: ToolDefinition[] = [fits];
    // @ts-expect-error 工具写的事件数据放不进 ChatEvents
    catalog.push(odd);
    // @ts-expect-error 工具写的事件名 ChatEvents 里没有
    catalog.push(unknownName);
    return catalog;
  },
);
