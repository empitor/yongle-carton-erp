import { useRef, useState } from 'react';
import { errorMessage } from '../../core/shared/index';
import { remoteCopyNote } from './attachment-slots';
import {
  clearThreadHistory,
  createThread,
  deleteThread,
  readAssistantState,
  readThread,
  type AssistantState,
} from './assistant-api';
import type { ChatThread } from './thread-view';
import { threadLoaders, type ThreadEvents, type ThreadsCore } from './thread-loaders';

/** 会话的三个请求（测试里换成替身，见 thread-loaders.ts） */
const requests = { readState: readAssistantState, readThread, createThread };

/**
 * 会话：会话列表和当前会话、执行过的方案；读列表、确保有会话、载入、新建、打开最近一段（thread-loaders.ts），清空、删除。
 * 换会话时要停语音、恢复待发附件、清掉半截回复，这些属于别的 hook，由组件以回调传进来（调用时才用，不在这里读它们）。
 */
export function useAssistantThreads(userId: string | undefined, on: ThreadEvents) {
  const [state, setState] = useState<AssistantState | null>(null),
    [thread, setThread] = useState<ChatThread | null>(null);
  const threadRef = useRef<ChatThread | null>(null),
    userRef = useRef(userId),
    choice = useRef(0),
    choosing = useRef<Promise<ChatThread | null> | null>(null);
  userRef.current = userId;
  threadRef.current = thread;
  const core: ThreadsCore = { userId, on, api: requests, state, setState, thread, setThread, threadRef, userRef, choice, choosing };
  const loaders = threadLoaders(core);
  const removers = threadRemovers(core, loaders);
  /** 换账号：会话列表、当前会话都清掉，还在路上的载入、新建作废 */
  const reset = () => {
    setThread(null);
    setState(null);
    choice.current++;
    choosing.current = null;
  };
  return { state, thread, setThread, threadRef, userRef, ...loaders, ...removers, reset };
}

/** 清空、删除当前会话（先问一句；正在发送、执行、上传时不动） */
function threadRemovers(c: ThreadsCore, loaders: ReturnType<typeof threadLoaders>) {
  const { userId, on, userRef } = c;
  const clearThread = async () => {
    if (on.locked()) return;
    const target = c.thread;
    if (
      !(await on.confirm({
        title: '清空会话',
        message: '这段聊天和本会话的附件都会清掉，还没执行的方案作废。订单等业务数据和操作记录不受影响。' + remoteCopyNote,
        confirmLabel: '清空会话',
        danger: true,
      }))
    )
      return;
    on.beforeSwitch();
    try {
      const owner = userId,
        next = await clearThreadHistory(currentId(target));
      if (userRef.current !== owner) return;
      c.setThread(next);
      on.onFresh('clear');
    } catch (e) {
      on.setError(errorMessage(e));
    }
  };
  const removeThread = async () => {
    if (on.locked()) return;
    if (
      !(await on.confirm({
        title: '删除会话',
        message: '本会话的聊天记录和附件都会删除，还没执行的方案作废。订单等业务数据和操作记录不受影响。' + remoteCopyNote,
        confirmLabel: '删除会话',
        danger: true,
      }))
    )
      return;
    on.beforeSwitch();
    const owner = userId;
    try {
      await deleteThread(currentId(c.thread));
      if (userRef.current !== owner) return;
      const nextState = await loaders.loadState();
      const nextThread = nextState.threads[0];
      if (nextThread) await loaders.loadThread(nextThread.id);
      else {
        c.setThread(null);
        c.threadRef.current = null;
        on.onFresh('remove');
      }
    } catch (e) {
      on.setError(errorMessage(e));
    }
  };
  return { clearThread, removeThread };
}

/** 清空、删除的是眼前这段会话；没有会话时（locked 已经拦下）说清楚，不发请求 */
function currentId(thread: ChatThread | null) {
  if (!thread) throw new Error('还没有打开会话。');
  return thread.id;
}
