import { Suspense, createContext, useContext, type ComponentType, type ReactNode } from 'react';
import type { HintRow, RecordPlan, RecordSlotData, RelatedData } from './record-slot-data';

/**
 * 插槽：前端模块用别的模块的东西，除了经那个模块的插座（web/sockets/）直接用，就是经这里留的两种位置。
 * - 组件插槽：页面里留给别的模块的位置。比如订单详情里的“财务”段由财务模块提供，本机管理员的数据管理编辑窗由数据管理提供。
 * - 服务接口：要读写别的模块的数据（调它的后端接口）时用的函数，由那个模块实现。
 *   比如今日页列收件箱、本机管理员复制 AI 识别文件。页面不直接请求别的模块的后端地址。
 * 带业务名的形状写在提供方的插座文件里，最外层装配（src/slots.ts，在 main.tsx 里填进来）从插座值推出类型并登记。
 * 没填时（单独测某个页面时就是这样）：组件插槽什么都不显示；收件箱、AI 识别文件、到期应收应付当作没有数据；
 * 本机管理员操作（useAdmin）会报错，不会悄悄跳过。
 */

/** 处理一份识别文件的结果：办成了带新文件的编号，没办成带原因（数据管理 modules/admin/shared 的 WorkspaceResponse 里的一条） */
export type WorkspaceFileResult =
  | { id: string; success: true; result: { id: string } }
  | { id: string; success: false; message: string };
/** 保存一份内存里的文件：type 是文件类型，filename 带扩展名；存好了才返回，没存成抛错（原因给人看） */
export type FileSaver = (bytes: ArrayBuffer, type: string, filename: string) => Promise<void>;

/** 别的模块交出来的界面组件（插座文件不引包，组件的类型经基础出口拿） */
export type UiComponent<P> = ComponentType<P>;

/** 本机管理员用的数据管理接口 */
export type AdminService = {
  /** 复制一份 AI 识别文件（本机管理员用来改识别结果、重新识别） */
  forkWorkspace(id: string): Promise<{ results: WorkspaceFileResult[] }>;
};

type DialogEnds = { close(): void; done(message: string): void };
type RecordKey = { id: number; version: number; number?: string; name?: string };
export type DocumentExportProps = RecordSlotData['exportProps'];
export type CompletionInfoProps = DialogEnds & {
  id: number; version: number; handler: string; notes: string; number?: string; date?: string;
};
export type ReceiptHistoryProps = RecordSlotData['receiptHistoryProps'];
export type Related = {
  data: RelatedData[keyof RelatedData] | null;
  plan: RecordPlan | null;
  error: string;
  canEdit: boolean;
};
export type ReadRelated = <K extends keyof RelatedData>(kind: K, id: number) => Promise<RelatedData[K]>;
export type RelatedBusinessProps = {
  related: Related;
  children?: ReactNode | ((hint: string) => ReactNode);
} & (
  | { entity: RecordSlotData['primaryRelated']; row: HintRow }
  | { entity: Exclude<keyof RelatedData, RecordSlotData['primaryRelated']>; row: { id: number; archived?: boolean } }
);

export type RecordDialog = RecordSlotData['dialog'];
export type RecordDialogProps = DialogEnds & { dialog: RecordDialog };
type RecordEntity = RecordSlotData['entity'];
export type RecordLifecycleProps = {
  entity: RecordEntity;
  noun: { noun: string; unit: string };
  action: 'archive' | 'restore';
  rows: RecordKey[];
};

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

const adminMissing = () => Promise.reject(new Error('本机管理入口没有装上，请刷新页面后重试。'));
/** 本机管理员操作用的接口（数据管理提供）；没装上时调用会报错，不会悄悄跳过。 */
export function useAdmin(): AdminService {
  return useSlots().admin ?? { forkWorkspace: adminMissing };
}

export function componentSlot<P extends object>(
  read: (slots: Slots) => ComponentType<P> | undefined,
  fallback: ReactNode = <p role="status">正在打开…</p>,
) {
  return function Slot(props: P) {
    const Impl = read(useSlots());
    return Impl ? <Suspense fallback={fallback}><Impl {...props} /></Suspense> : null;
  };
}
