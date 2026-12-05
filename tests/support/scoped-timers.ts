// 只管这条测试自己的假计时器，用法照 node:test 的 mock.timers（apis、now、tick、runAll、reset）。
// 为什么不用 mock.timers：npm test 让同一组的测试文件共用一个进程（--test-isolation=none），mock.timers 换掉的是全进程的
// setTimeout、Date……别的文件留下还在跑的活这时排的计时器也变成假的、拿到的时间也是假的，测试一结束就被丢掉、永远不跑。
// 这里按异步上下文（AsyncLocalStorage）认：开假计时器之后、这条测试里起的异步链排的才是假的（到点的回调也还在里面），别处的照真的跑。
import { AsyncLocalStorage } from 'node:async_hooks';
import type { TestContext } from 'node:test';

type Api = 'setTimeout' | 'setInterval' | 'setImmediate' | 'Date';
type Callback = (...args: unknown[]) => void;
/** 假计时器排下的一个（被测代码存着它、到时 clear；有的会调 unref） */
class FakeTimer {
  constructor(
    public at: number,
    readonly order: number,
    readonly fire: () => void,
    readonly every: number | null,
  ) {}
  unref() {
    return this;
  }
  ref() {
    return this;
  }
  hasRef() {
    return true;
  }
}

/** 换掉的全局名字：开哪个接口换哪几个 */
const NAMES: Record<Api, string[]> = {
  setTimeout: ['setTimeout', 'clearTimeout'],
  setInterval: ['setInterval', 'clearInterval'],
  setImmediate: ['setImmediate', 'clearImmediate'],
  Date: ['Date'],
};

/** 假的 Date：在假计时器里不带参数的 new Date()、Date.now()、Date() 用假时间，别处照真的；instanceof 照旧认真的日期 */
function scopedDate(RealDate: DateConstructor, inScope: () => boolean, now: () => number) {
  return new Proxy(RealDate, {
    construct: (target, args, newTarget) => {
      const made: unknown = Reflect.construct(target, args.length === 0 && inScope() ? [now()] : args, newTarget);
      if (!(made instanceof RealDate)) throw new Error('假日期没造出日期');
      return made;
    },
    apply: (target, self, args) => (inScope() ? new RealDate(now()).toString() : String(Reflect.apply(target, self, args))),
    get: (target, key, receiver) => {
      if (key === 'now') return () => (inScope() ? now() : RealDate.now());
      const value: unknown = Reflect.get(target, key, receiver);
      return value;
    },
  });
}

/**
 * 开假计时器：从这一刻起，这条测试里起的异步链用 apis 里的假接口，假时间从 now 起（默认 0）。
 * 给了 t 就在测试结束时自动还原；没给的自己调 reset()。
 */
export function scopedTimers(t: Pick<TestContext, 'after'> | null, options: { apis: Api[]; now?: number | Date }) {
  const scope = new AsyncLocalStorage<true>();
  const inScope = () => scope.getStore() === true;
  const pending = new Set<FakeTimer>();
  const RealDate = Date;
  const real = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    setImmediate: globalThis.setImmediate,
    clearImmediate: globalThis.clearImmediate,
  };
  let now = options.now instanceof RealDate ? options.now.getTime() : options.now ?? 0,
    order = 0;
  const schedule = (fn: Callback, delay: number, args: unknown[], every: number | null) => {
    const timer = new FakeTimer(now + delay, order++, () => fn(...args), every);
    pending.add(timer);
    return timer;
  };
  /** 被测代码清的可能是假的，也可能是在别处排的真的 */
  const clear = (realClear: (handle: never) => void) => (handle: unknown) => {
    if (handle instanceof FakeTimer) pending.delete(handle);
    else if (handle !== undefined && handle !== null) Reflect.apply(realClear, globalThis, [handle]);
  };
  const fakes: Record<string, unknown> = {
    // 和真的一样：不到 1 毫秒的按 1 毫秒
    setTimeout: (fn: Callback, ms?: number, ...args: unknown[]) =>
      inScope() ? schedule(fn, Math.max(1, ms ?? 1), args, null) : real.setTimeout(fn, ms, ...args),
    clearTimeout: clear(real.clearTimeout),
    setInterval: (fn: Callback, ms?: number, ...args: unknown[]) => {
      const every = Math.max(1, ms ?? 1);
      return inScope() ? schedule(fn, every, args, every) : real.setInterval(fn, ms, ...args);
    },
    clearInterval: clear(real.clearInterval),
    setImmediate: (fn: Callback, ...args: unknown[]) =>
      inScope() ? schedule(fn, 0, args, null) : real.setImmediate(fn, ...args),
    clearImmediate: clear(real.clearImmediate),
    Date: scopedDate(RealDate, inScope, () => now),
  };
  const saved = options.apis.flatMap((api) => NAMES[api]).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  for (const [name] of saved) Object.defineProperty(globalThis, name, { value: fakes[name], configurable: true, writable: true });
  scope.enterWith(true);
  let restored = false;
  const reset = () => {
    if (restored) return;
    restored = true;
    pending.clear();
    for (const [name, descriptor] of saved)
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
  };
  t?.after(reset);
  /** 往前推 ms 毫秒：时间先到终点，再按到点先后跑（和 mock.timers 一样），跑的时候还在假计时器里，它们再排的也是假的 */
  const tick = (ms = 1) => {
    now += ms;
    for (;;) {
      const next = [...pending].filter((x) => x.at <= now).sort((a, b) => a.at - b.at || a.order - b.order)[0];
      if (!next) return;
      if (next.every === null) pending.delete(next);
      else next.at += next.every;
      scope.run(true, next.fire);
    }
  };
  return {
    tick,
    /** 推到现在排着的最晚那个到点 */
    runAll() {
      const last = Math.max(now, ...[...pending].map((x) => x.at));
      tick(last - now);
    },
    /** 假时间的毫秒数 */
    now: () => now,
    reset,
  };
}
