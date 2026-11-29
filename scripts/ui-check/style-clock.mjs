// 样式比对的时钟：浏览器和隔离实例的服务端都把“现在”定在业务日（北京时间）的中午 12:00，
// 之后每过 1 秒真实时间只走 1 毫秒。同一业务日里跑几遍，种子数据的时间、收件箱的收到时间、
// 流水的记录时间、“今天用过”这类字都一样；日期仍是今天，和种子数据里跟着业务日走的日期对得上。
// 业务日换了（北京时间零点 = 意大利 17:00）锚点跟着换，所以 baseline 和 compare 要在同一个业务日里跑。
//
// 两种用法：
//   浏览器：context.addInitScript(fakeDate, anchor)（style-run.mjs）
//   服务端：node --import tsx --import <本文件的地址>?at=<毫秒> server.mts（只认地址里带的 at，不带就什么都不做）
// 定时器、performance.now 照常走（页面和服务端里等一会儿的代码不受影响），只换 Date。

/** 把 Date 换成从 anchor 起、慢 1000 倍走的钟（new Date()、Date.now()、Date() 都换；带参数的照旧）。
 *  每次取时间至少比上一次多 1 毫秒：种子数据一条接一条建，时间先后和建的先后一样，按时间排的列表不会因为同一毫秒排乱。
 *  浏览器里 addInitScript 只带过去函数本身，所以用到的都写在里面 */
export function fakeDate(anchor) {
  const Real = Date;
  const started = Real.now();
  let last = 0;
  const now = () => (last = Math.max(last + 1, anchor + Math.floor((Real.now() - started) / 1000)));
  globalThis.Date = new Proxy(Real, {
    construct: (target, args, newTarget) =>
      Reflect.construct(target, args.length ? args : [now()], newTarget),
    apply: () => new Real(now()).toString(),
    get: (target, key) => (key === 'now' ? now : Reflect.get(target, key)),
  });
}

/** 业务日（北京时间，lib.mjs 的 businessDay）中午 12:00 的毫秒数 */
export const clockAnchor = (day) => Date.parse(day + 'T12:00:00+08:00');

const at = new URL(import.meta.url).searchParams.get('at');
if (at) fakeDate(Number(at));
