// 服务端真正挂了哪些地址：按全部选项装一遍 createApp（内存库、临时目录、假模型），装的时候记下每个 express
// 路由器挂了哪些子路由器和路由，拼成完整地址，连同请求方法、注册它的源文件（调用栈里第一个 server/ 下的文件）
// 和是不是经按接口表注册的 route() 注册的（调用栈里有 route.ts）。
// 认不出来的不丢：地址不是文字（正则）的照记、标上 odd；use 挂的不是路由器的处理函数（中间件、直接回答的、
// 包了一层的子路由器）另记一份，连同挂的位置和注册文件，交给检查逐条对。只放过前端页面的兜底路由 /{*path}。
// 给“登记的地址都还在”（功能清单的接口、地址前缀归属）、“写地址都登记在一条业务动作上”、“地址都在接口表里”这类检查用。
import express from 'express';
import { createApp } from '../../server/app.js';
import { AuthManager } from '../../modules/accounts/server/index.js';
import { ProblemLog } from '../../modules/core/server/index.js';
import { assistantFixture } from '../support/assistant-fixture.js';

type Fn = (...args: unknown[]) => unknown;
type Registered = { at: At; route: { methods: Record<string, boolean> }; file: string; viaTable: boolean };
/** express 路由器原型上要换掉的两个方法（装的时候记下挂了什么） */
type RouterProto = { use: Fn; route: (path: unknown) => Registered['route'] };
const isRouterProto = (v: unknown): v is RouterProto =>
  (typeof v === 'object' || typeof v === 'function') && v !== null && 'use' in v && typeof v.use === 'function' && 'route' in v && typeof v.route === 'function';
/**
 * 一条路由：地址拆成段，methods 是小写的请求方法，file 是注册它的源文件（相对项目根、正斜杠），
 * viaTable 是经 route()（按接口表）注册的，odd 是地址（或它挂的位置）不是文字时的原样写法
 */
type ServerRoute = { segments: string[]; methods: string[]; file: string; viaTable: boolean; odd?: string };
/** use 挂的、不是路由器的一个处理函数：挂在哪（拆成段）、谁挂的 */
type ServerHandler = { segments: string[]; file: string; odd?: string };
const segments = (path: string) => path.split('?')[0].split('/').filter(Boolean);
/** 一个挂载位置或路由地址：文字拆成段；正则这类不是文字的整个算一段，odd 记下原样写法 */
type At = { segments: string[]; odd?: string };
const atsOf = (spec: unknown): At[] =>
  [spec].flat(Infinity).map((p) => (typeof p === 'string' ? { segments: segments(p) } : { segments: ['〔' + String(p) + '〕'], odd: String(p) }));
/** use 的参数照 express 的认法拆成挂载位置和处理函数：第一个参数（数组取第一项）不是函数的才是位置 */
function useArgs(args: unknown[]) {
  let first: unknown = args[0];
  while (Array.isArray(first) && first.length > 0) first = first[0];
  return typeof first === 'function' ? { spec: '/', fns: args.flat(Infinity) } : { spec: args[0], fns: args.slice(1).flat(Infinity) };
}
/** 前端页面的兜底路由（server/app.ts 的 app.get('/{*path}')）：不是接口，唯一放过的一条 */
const pageFallback = (route: string[]) => route.length === 1 && /^\{\*\w+\}$/.test(route[0]);
const serverFrame = /[\\/]((?:modules[\\/][\w-]+[\\/])?server[\\/][^:()]+\.ts)/;
/** 按接口表注册路由的 route()：它替调用方注册，注册文件算调用它的那个文件 */
const registrar = 'modules/core/server/http/route.ts';
/** 调用栈里 server/ 下的源文件，近的在前 */
const stackFiles = () =>
  (new Error().stack ?? '')
    .split('\n')
    .map((l) => serverFrame.exec(l)?.[1]?.replace(/\\/g, '/'))
    .filter((f) => f !== undefined);

type Recorded = { routes: ServerRoute[]; handlers: ServerHandler[] };
/** 装一遍 build 建的应用，返回全部路由（前端页面的兜底路由 /{*path} 不算）和 use 挂的非路由器处理函数 */
function record(build: () => { router: object }): Recorded {
  const proto: unknown = express.Router.prototype;
  if (!isRouterProto(proto)) throw new Error('express 的路由器原型上没有 use、route，认不出挂了哪些路由');
  const { use, route } = proto;
  const mounts = new Map<object, [unknown, object][]>(),
    paths = new Map<object, Registered[]>(),
    handlers = new Map<object, { spec: unknown; file: string }[]>();
  const list = <T>(m: Map<object, T[]>, k: object) => {
    const found = m.get(k);
    if (found) return found;
    const made: T[] = [];
    m.set(k, made);
    return made;
  };
  proto.use = function (this: object, ...args: unknown[]) {
    const { spec, fns } = useArgs(args);
    const file = stackFiles().find((f) => f !== registrar) ?? '';
    for (const fn of fns)
      if (typeof fn === 'function') {
        if ('stack' in fn) list(mounts, this).push([spec, fn]);
        else list(handlers, this).push({ spec, file });
      }
    return use.apply(this, args);
  };
  proto.route = function (this: object, path: unknown) {
    const r = route.call(this, path);
    const stack = stackFiles();
    const file = stack.find((f) => f !== registrar) ?? '';
    // 一条路由挂几个地址的写法（router.post(['/setup', '/login'], …)）每个地址各算一条
    for (const at of atsOf(path)) list(paths, this).push({ at, route: r, file, viaTable: stack.includes(registrar) });
    return r;
  };
  try {
    const app = build();
    const out: Recorded = { routes: [], handlers: [] };
    const walk = (router: object, prefix: string[], odd: string | undefined) => {
      for (const p of paths.get(router) || []) {
        const full = [...prefix, ...p.at.segments];
        if (!pageFallback(full))
          out.routes.push({ segments: full, methods: Object.keys(p.route.methods), file: p.file, viaTable: p.viaTable, odd: odd ?? p.at.odd });
      }
      for (const h of handlers.get(router) || [])
        for (const at of atsOf(h.spec)) out.handlers.push({ segments: [...prefix, ...at.segments], file: h.file, odd: odd ?? at.odd });
      for (const [spec, child] of mounts.get(router) || [])
        for (const at of atsOf(spec)) walk(child, [...prefix, ...at.segments], odd ?? at.odd);
    };
    walk(app.router, [], undefined);
    return out;
  } finally {
    Object.assign(proto, { use, route });
  }
}

/** 装一遍正式装配的应用 */
function collect(): Recorded {
  const f = assistantFixture();
  const auth = new AuthManager(':memory:');
  const problems = new ProblemLog();
  try {
    // 和正式装配一样：助手、识别导入、正式导入、到货识别、提示词设置页用的是同一套
    return record(() =>
      createApp(f.store, {
        auth,
        assistant: f.manager,
        aiSettings: f.settings,
        imports: f.deps.imports,
        execution: f.deps.execution,
        promptModules: f.promptModules,
        problems,
      }),
    );
  } finally {
    problems.close();
    auth.close();
    f.close();
  }
}

/** 一条路由按“一个方法一条”展开（写法见 serverRouteList） */
const listed = (list: ServerRoute[]) =>
  list.flatMap((r) =>
    r.methods.map((m) => ({
      method: m.toUpperCase(),
      path: '/' + r.segments.slice(1).map((s) => (s.startsWith(':') ? ':id' : s)).join('/'),
      full: '/' + r.segments.join('/'),
      file: r.file,
      viaTable: r.viaTable,
      odd: r.odd,
    })),
  );
/** use 挂的处理函数：full 是挂的完整位置（带 /api，变量段照写），file 是挂它的源文件 */
const shownHandlers = (list: ServerHandler[]) => list.map((h) => ({ full: '/' + h.segments.join('/'), file: h.file, odd: h.odd }));
/** 回归样例用：装一遍给的应用（express()），照 serverRouteList、serverHandlerList 的写法列出它挂的路由和处理函数 */
export const routesOf = (build: () => { router: object }) => {
  const r = record(build);
  return { routes: listed(r.routes), handlers: shownHandlers(r.handlers) };
};

let mounted: Recorded | undefined;
const recorded = () => (mounted ??= collect());
const same = (want: string[], route: string[]) =>
  want.every((s, i) => route[i] === s || (route[i]?.startsWith(':') && route[i] !== undefined));

/** 有路由挂在这个前缀下面（或者就是它） */
export const hasRouteUnder = (prefix: string) => {
  const want = segments(prefix);
  return recorded().routes.some((r) => r.segments.length >= want.length && same(want, r.segments));
};

/**
 * 全部路由：一条路由一个方法一条，method 大写，path 去掉 /api、变量段统一写成 :id（'/flow/:id/correct'），file 是注册它的源文件，
 * full 是完整地址（带 /api，变量段照写），viaTable 是经 route()（按接口表）注册的，odd 是地址不是文字时的原样写法
 */
export const serverRouteList = () => listed(recorded().routes);
export type ServerRouteEntry = ReturnType<typeof serverRouteList>[number];
/** use 挂的、不是路由器的处理函数（中间件、直接回答的），一个一条：挂在哪、谁挂的 */
export const serverHandlerList = () => shownHandlers(recorded().handlers);
