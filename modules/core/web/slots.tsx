import { Suspense, createContext, useContext, type ComponentType, type ReactNode } from 'react';
import type { RecordSlotData } from './record-slot-data';

/**
 * 插槽：前端模块用别的模块的东西，除了经那个模块的插座（web/sockets/）直接用，就是经这里留的两种位置。
 * - 组件插槽：页面里留给别的模块的位置。比如订单详情里的“财务”段由财务模块提供，本机管理员的数据管理编辑窗由数据管理提供。
 * - 服务接口：要读写别的模块的数据（调它的后端接口）时用的函数，由那个模块实现。
 *   比如今日页列收件箱、本机管理员复制 AI 识别文件。页面不直接请求别的模块的后端地址。
 * 基础只给插槽的写法（容器 SlotProvider、组件插槽 componentSlot），不知道有哪些插槽：要插槽的一方在自己的
 * web/sockets/ 里写要的形状、用 componentSlot 留位置；最外层装配（src/slots.ts，在 main.tsx 里填进来）按提供方的插座值填。
 * 没填时（单独测某个页面时就是这样）：组件插槽什么都不显示，服务接口是 undefined，由用的一方说清楚没装上。
 */

/** 保存一份内存里的文件：type 是文件类型，filename 带扩展名；存好了才返回，没存成抛错（原因给人看） */
export type FileSaver = (bytes: ArrayBuffer, type: string, filename: string) => Promise<void>;

/** 别的模块交出来的界面组件（插座文件不引包，组件和画出来的内容的类型经基础出口拿） */
export type UiComponent<P> = ComponentType<P>;
export type UiNode = ReactNode;

/** 装配填的全部插槽（形状由装配 src/slots.ts 的 AppSlots 接进来） */
export type Slots = Partial<RecordSlotData['providers']>;

const SlotContext = createContext<Slots>({});
export const SlotProvider = SlotContext.Provider;
export const useSlots = () => useContext(SlotContext);

type SessionReader = {
  read(options?: { signal?: AbortSignal; quiet?: boolean }): Promise<Response>;
  parse(body: unknown): RecordSlotData['session'] | null;
};
let sessionReader: SessionReader | undefined;

/** 账号会话也供组件外的请求入口使用，由启动装配在 React 渲染前填入。 */
export function registerAccountSessionReader(reader: SessionReader) {
  sessionReader = reader;
}

function registeredSession() {
  if (!sessionReader) throw new Error('账号会话读取没有装上，请刷新页面后重试。');
  return sessionReader;
}

export async function readSessionResponse(options?: Parameters<SessionReader['read']>[0]) {
  return registeredSession().read(options);
}

export function parseSessionState(body: unknown) {
  return registeredSession().parse(body);
}

/**
 * 留一个组件位置：read 从装配填的插槽里取（返回类型写成用的一方插座里要的形状，装配填的对不上就编译不过）；
 * 按需加载时先显示 fallback，没填时什么都不显示。
 */
export function componentSlot<P extends object>(
  read: (slots: Slots) => ComponentType<P> | undefined,
  fallback: ReactNode = <p role="status">正在打开…</p>,
) {
  return function Slot(props: P) {
    const Impl = read(useSlots());
    return Impl ? <Suspense fallback={fallback}><Impl {...props} /></Suspense> : null;
  };
}
