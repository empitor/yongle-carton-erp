// 助手换会话的先后（modules/assistant/web/thread-loaders.ts）：点了“新会话”马上发，问答进新会话；
// 登录、打开窗口时自动打开最近一段的请求晚回来，不把人刚定的会话换回去。纯数据、请求用替身，不起服务、不渲染页面。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AssistantState } from '../web/assistant-api.js';
import { threadLoaders, type ThreadsCore } from '../web/thread-loaders.js';
import type { ChatThread } from '../web/thread-view.js';
import type { ThreadView } from '../shared/index.js';

const ai = { ready: true, model: '虚构模型', message: '' };
const threadView = (id: string): ThreadView => ({
  id,
  title: '虚构会话' + id,
  orderWorkflow: undefined,
  messages: [],
  pendingAttachments: [],
  previousAttachments: [],
  busy: false,
  ai,
});
const stateWith = (ids: string[]): AssistantState => ({
  speechAvailable: false,
  thinking: 'high',
  ai,
  tools: [],
  toolRevision: 0,
  canManageTools: false,
  threads: ids.map((id) => ({ id, title: '虚构会话' + id, updatedAt: '2026-12-01T00:00:00.000Z' })),
});

/** 一个由测试决定什么时候回来的请求 */
type Pending<T> = { resolve: (value: T) => void; reject: (e: Error) => void };
function later<T>(list: Pending<T>[]) {
  return new Promise<T>((resolve, reject) => list.push({ resolve, reject }));
}
/** 让已经回来的请求的后续都跑完 */
const settle = () => new Promise((r) => setImmediate(r));

/** 会话替身：读列表、读一段、新建都排队，测试按需让它们回来；setThread 当场更新引用（相当于页面重新渲染了） */
function threadsFixture(shown: string | null = null) {
  const reads: Pending<AssistantState>[] = [],
    opens = new Map<string, Pending<ThreadView>[]>(),
    creates: Pending<ThreadView>[] = [],
    errors: string[] = [];
  const thread: { current: ChatThread | null } = { current: shown ? threadView(shown) : null };
  const opening = (id: string) => {
    const list = opens.get(id) ?? [];
    opens.set(id, list);
    return list;
  };
  const core: ThreadsCore = {
    userId: '虚构账号',
    on: {
      setError: (m) => errors.push(m),
      confirm: async () => true,
      locked: () => false,
      beforeSwitch: () => undefined,
      onLoaded: () => undefined,
      onFresh: () => undefined,
    },
    api: {
      readState: () => later(reads),
      readThread: (id) => later(opening(id)),
      createThread: () => later(creates),
    },
    state: null,
    setState: (s) => {
      core.state = s;
    },
    thread: thread.current,
    setThread: (t) => {
      thread.current = t;
      core.threadRef.current = t;
    },
    threadRef: { current: thread.current },
    userRef: { current: '虚构账号' },
    choice: { current: 0 },
    choosing: { current: null },
  };
  const opened = (id: string) => {
    const next = opens.get(id)?.shift();
    if (!next) throw new Error('测试数据：会话 ' + id + ' 没有在读');
    next.resolve(threadView(id));
  };
  return {
    core,
    loaders: threadLoaders(core),
    shown: () => thread.current?.id ?? null,
    errors,
    /** 读列表的请求回来：列表里是这几段（最近的在前） */
    listed: async (ids: string[]) => {
      const next = reads.shift();
      if (!next) throw new Error('测试数据：没有在读会话列表');
      next.resolve(stateWith(ids));
      await settle();
    },
    opened: async (id: string) => {
      opened(id);
      await settle();
    },
    created: async (id: string) => {
      const next = creates.shift();
      if (!next) throw new Error('测试数据：没有在新建会话');
      next.resolve(threadView(id));
      await settle();
    },
    pending: () => ({ reads: reads.length, creates: creates.length, opens: [...opens].filter(([, l]) => l.length).map(([id]) => id) }),
  };
}

test('点了“新会话”还没建好就发：等新会话建好，发进新会话，不用眼前的旧会话', async () => {
  const f = threadsFixture('旧');
  f.core.state = stateWith(['旧']);
  void f.loaders.newThread();
  const target: { thread?: ChatThread } = {};
  const sending = f.loaders.ensureThread().then((t) => (target.thread = t));
  await settle();
  assert.equal(target.thread?.id, undefined, '新会话还没建好，不能先定下发进哪段');
  await f.created('新');
  await sending;
  assert.equal(target.thread?.id, '新');
  assert.equal(f.shown(), '新');
});

test('登录后读会话列表晚回来：已经点了“新会话”，不把新会话换回最近那段', async () => {
  const f = threadsFixture();
  const latest = f.loaders.loadLatest(false);
  void f.loaders.newThread();
  await f.created('新');
  // 登录时发出的那次读列表：发出时新会话还没建，列表里最近的是旧的
  await f.listed(['旧']);
  // 新会话建好以后又读了一次列表（新会话排最前）
  await f.listed(['新', '旧']);
  for (const id of f.pending().opens) await f.opened(id);
  await latest;
  assert.equal(f.shown(), '新');
});

test('最近那段已经在读、还没回来时点了“新会话”：晚回来的那段不把新会话换回去', async () => {
  const f = threadsFixture();
  const latest = f.loaders.loadLatest(false);
  await f.listed(['旧']);
  assert.deepEqual(f.pending().opens, ['旧']);
  void f.loaders.newThread();
  await f.created('新');
  await f.listed(['新', '旧']);
  await f.opened('旧');
  await latest;
  assert.equal(f.shown(), '新');
});

test('打开窗口时已经有会话就不换（onlyIfNone）；没有会话时打开最近那段', async () => {
  const shown = threadsFixture('眼前');
  const keep = shown.loaders.loadLatest(true);
  await shown.listed(['最近', '眼前']);
  await keep;
  assert.equal(shown.shown(), '眼前');
  assert.deepEqual(shown.pending().opens, []);
  const empty = threadsFixture();
  const open = empty.loaders.loadLatest(true);
  await empty.listed(['最近']);
  await empty.opened('最近');
  await open;
  assert.equal(empty.shown(), '最近');
});

test('在下拉里先点 A 又点 B，A 晚回来：眼前是 B', async () => {
  const f = threadsFixture('旧');
  const a = f.loaders.loadThread('A');
  const b = f.loaders.loadThread('B');
  await f.opened('B');
  await f.opened('A');
  await Promise.all([a, b]);
  assert.equal(f.shown(), 'B');
});

test('没有会话时发：用列表里最近那段；列表也是空的就新建一段，同时发的两次只建一段', async () => {
  const f = threadsFixture();
  f.core.state = stateWith(['最近']);
  const first = f.loaders.ensureThread();
  await f.opened('最近');
  assert.equal((await first).id, '最近');
  const g = threadsFixture();
  g.core.state = stateWith([]);
  const both = Promise.all([g.loaders.ensureThread(), g.loaders.ensureThread()]);
  await settle();
  assert.equal(g.pending().creates, 1, '只建一段');
  await g.created('新');
  assert.deepEqual((await both).map((t) => t.id), ['新', '新']);
});
