import type { RefObject } from 'react';
import { errorMessage } from '../../core/shared/index';
import type { ThreadView } from '../shared/index';
import type { AssistantState } from './assistant-api';
import type { ConfirmFn } from './assistant-types';
import type { ChatThread } from './thread-view';

/** 会话的三个请求：页面用 assistant-api.ts 的，测试换成替身 */
export type ThreadRequests = {
  readState: () => Promise<AssistantState>;
  readThread: (id: string) => Promise<ThreadView>;
  createThread: () => Promise<ThreadView>;
};

/** 换会话时要别的 hook 一起做的事，由组件以回调传进来（调用时才用，不在这里读它们） */
export type ThreadEvents = {
  setError: (message: string) => void;
  confirm: ConfirmFn;
  /** 正在发送、执行、上传时不能清空或删除会话 */
  locked: () => boolean;
  /** 换会话之前（停掉语音） */
  beforeSwitch: () => void;
  /** 载入了一段会话（恢复它的待发附件） */
  onLoaded: (thread: ThreadView) => void;
  /** 当前会话换成新建的、清空了或删掉了：清掉待发附件、半截回复、核对区 */
  onFresh: (kind: 'new' | 'clear' | 'remove') => void;
};

/** 这一次渲染里的会话状态和设置函数：useAssistantThreads 的几组操作都从这里取 */
export type ThreadsCore = {
  userId: string | undefined;
  on: ThreadEvents;
  api: ThreadRequests;
  state: AssistantState | null;
  setState: (state: AssistantState | null) => void;
  thread: ChatThread | null;
  setThread: (thread: ChatThread | null) => void;
  threadRef: RefObject<ChatThread | null>;
  userRef: RefObject<string | undefined>;
  /** 眼前看哪段每定一次加一（载入、新建、发送时定下用哪段）：回来时号变了的请求作废 */
  choice: RefObject<number>;
  /** 刚定下、还在路上的那段（载入或新建中）：发送先等它到了 */
  choosing: RefObject<Promise<ChatThread | null> | null>;
};

/**
 * 读会话列表、载入一段会话、确保有会话、新建会话、打开最近一段。
 * 换会话按先后算：后定的赢，先发出、晚回来的载入不把眼前这段换回去；点了“新会话”还没建好就发，等它建好、发进新的那段。
 */
export function threadLoaders(c: ThreadsCore) {
  const { userId, on, userRef, threadRef, choice } = c;
  const mine = () => userRef.current === userId;
  const loadState = () =>
    c.api.readState().then((s) => {
      if (!mine()) throw new Error('账号已切换，已丢弃旧账号响应。');
      c.setState(s);
      return s;
    });
  /**
   * 定下眼前看哪段：记一个新号；请求回来时号没变（其间没人另定）、账号没换才换上，否则作废（回 null）。
   * 引用当场跟上，不等重新渲染。
   */
  function choose(request: Promise<ThreadView>, shown?: (t: ThreadView) => void) {
    const ticket = ++choice.current;
    const arrived = request.then((t) => {
      if (!mine() || choice.current !== ticket) return null;
      threadRef.current = t;
      c.setThread(t);
      shown?.(t);
      return t;
    });
    c.choosing.current = arrived;
    const done = () => {
      if (c.choosing.current === arrived) c.choosing.current = null;
    };
    arrived.then(done, done);
    return arrived;
  }
  /** 眼前换成这段（下拉里点的、刷新眼前这段）：比它早发出、晚回来的载入都作废 */
  const loadThread = (id: string) => {
    on.beforeSwitch();
    return choose(c.api.readThread(id), on.onLoaded);
  };
  async function ensureThread(): Promise<ChatThread> {
    // 刚定的那段还在路上（点了“新会话”、在下拉里换了一段）：等它到了再看，不发进上一段
    const pending = c.choosing.current;
    if (pending) {
      await pending;
      return ensureThread();
    }
    if (!mine()) throw new Error('账号已切换。');
    if (threadRef.current) return threadRef.current;
    // 优先复用列表里最近的会话，避免用户只是打开助手或语音回填后
    // 因为当前未选中会话而每次发送都新建一个“新会话”。
    const existing = c.state?.threads[0];
    const chosen = await (existing ? loadThread(existing.id) : choose(c.api.createThread()));
    if (chosen && !existing) void loadState();
    // 没换上（其间又定了别的、换了账号）：按现在的再看一遍
    return chosen ?? ensureThread();
  }
  const newThread = async () => {
    on.beforeSwitch();
    try {
      if (!(await choose(c.api.createThread()))) return;
      on.onFresh('new');
      await loadState();
    } catch (e) {
      if (!mine()) return;
      on.setError(errorMessage(e));
    }
  };
  /**
   * 打开最近一段（登录后、打开窗口时页面自己开的，不算人定的）：读列表期间人另定过（新建、换了一段、发送）就作罢；
   * onlyIfNone 时眼前已经有会话也不换
   */
  const loadLatest = async (onlyIfNone: boolean) => {
    const ticket = choice.current;
    const latest = (await loadState()).threads[0];
    if (!latest || choice.current !== ticket || c.choosing.current || (onlyIfNone && threadRef.current)) return;
    await loadThread(latest.id);
  };
  return { loadState, loadThread, ensureThread, newThread, loadLatest };
}
