import { Suspense, createContext, useContext, type ComponentType } from 'react';
import type { ArchiveResult } from '../../shared/core/index';
import { canViewFinance, useAuthState } from './auth-state';

/**
 * 插槽：前端模块用别的模块的东西，只通过这里定义的两种接口。
 * - 组件插槽：页面里留给别的模块的位置。比如订单详情里的“财务”段由财务模块提供，本机管理员的数据管理编辑窗由数据管理提供。
 * - 服务接口：要读写别的模块的数据（调它的后端接口）时，用这里定义好的函数，由那个模块实现。
 *   比如今日页列收件箱、本机管理员复制 AI 识别文件。页面不直接请求别的模块的后端地址。
 * 由最外层装配（src/slots.ts，在 main.tsx 里填进来）把各模块的实现放进去。
 * 没填时（单独测某个页面时就是这样）：组件插槽什么都不显示；收件箱、AI 识别文件、到期应收应付当作没有数据；
 * 本机管理员操作（useAdmin）会报错，不会悄悄跳过。
 */

/*
 * 服务接口交出的数据：只列用的模块要的几项。基础模块看不到提供方模块的视图类型，提供方的视图要能赋给这里的类型
 * （类型检查在 src/slots.ts 装配时查）。
 */

/** 处理一份识别文件的结果：办成了带新文件的编号，没办成带原因（数据管理 shared/admin 的 WorkspaceResponse 里的一条） */
export type WorkspaceFileResult =
  | { id: string; success: true; result: { id: string } }
  | { id: string; success: false; message: string };
/** 收件箱的一条：今日页列的几项（收件箱 shared/inbox 的 InboxItem） */
export type InboxSlotItem = {
  id: number;
  channel: string;
  senderName: string;
  text: string;
  fileName: string | null;
};
/** 收件箱页转订单窗要的一条收件（收件箱 shared/inbox 的 InboxItem 里的几项）；status 是 pending、converted、ignored */
type InboxOrderSlotItem = {
  id: number;
  version: number;
  status: string;
  senderName: string;
  conversation: string;
  text: string;
  fileName: string | null;
};
/** 今日页里的一份 AI 识别文件：那一行要的几项（识别导入的文件列表摘要） */
export type AiFileSlotItem = {
  id: string;
  fileName: string;
  hasDraft?: boolean;
  markStatus?: string;
  arrivalStatus?: string;
};
/** 今日页右栏近期到期的一笔应收应付（财务 GET /finance/due-soon 的一行）；kind 是 receivable 或 payable */
export type DueSoonRow = {
  id: number;
  installment_id: number;
  kind: string;
  party_name: string;
  balance: number;
  days_to_due: number;
};

/** 保存一份内存里的文件：type 是文件类型，filename 带扩展名；存好了才返回，没存成抛错（原因给人看） */
export type FileSaver = (bytes: ArrayBuffer, type: string, filename: string) => Promise<void>;

/** 本机管理员用的数据管理接口 */
export type AdminService = {
  /** 复制一份 AI 识别文件（本机管理员用来改识别结果、重新识别） */
  forkWorkspace(id: string): Promise<{ results: WorkspaceFileResult[] }>;
};

export type Slots = {
  /** 订单、送货、到货详情里的“财务”段：这笔单据的应收应付、收付款和凭证（财务模块） */
  FinanceRelated?: ComponentType<{ kind: 'orders' | 'delivery' | 'arrival'; id: number }>;
  /** 本机管理员的数据管理编辑窗（数据管理） */
  DataManagementEditor?: ComponentType<{ close: () => void; initialModule?: string }>;
  /**
   * 收件箱页里把一条收件转成订单的新建订单窗（识别导入）：fileUrl 是原件的下载地址（没有原件是 null），
   * 订单存好后调 markConverted 把这条收件标为已转订单（收件箱的请求，由收件箱页传进来）
   */
  InboxOrderDialog?: ComponentType<{
    row: InboxOrderSlotItem;
    fileUrl: string | null;
    markConverted(item: { id: number; version: number }): Promise<unknown>;
    close(): void;
  }>;
  /** 今日页里的 AI 识别文件：还要人处理的那些，和每份那一行的进度文字（识别导入） */
  aiFiles?: { open(): Promise<AiFileSlotItem[]>; note(workspace: AiFileSlotItem): string };
  /** 收件箱：今日页列待处理的 */
  inbox?: {
    pending(limit: number): Promise<{ rows: InboxSlotItem[]; total: number }>;
  };
  /** 今日页右栏近期到期的应收应付（财务）；没有财务权限时是空的 */
  finance?: { dueSoon(days: number, limit: number): Promise<DueSoonRow[]> };
  /** 本机管理员用的数据管理接口（数据管理） */
  admin?: AdminService;
  /** 保存内存里的文件（装配：安卓 App 里交给 App 存进手机“下载”）；没填就是交给浏览器下载（src/ui/save-file.ts） */
  saveFile?: FileSaver;
  /** 识别文件的归档、恢复、永久删除（识别导入）：数据管理和 AI 导入页走同一个地址 */
  workspaceFiles?: {
    change(
      action: 'archive' | 'restore' | 'delete',
      items: { id: string; version: number }[],
    ): Promise<ArchiveResult<string>>;
  };
  /** 密码输入框默认最大长度（账号模块提供，给不引共用-账号的业务删除确认窗用） */
  passwordMaxLength?: number;
};

const SlotContext = createContext<Slots>({});
export const SlotProvider = SlotContext.Provider;
export const useSlots = () => useContext(SlotContext);

const adminMissing = () => Promise.reject(new Error('本机管理入口没有装上，请刷新页面后重试。'));
/** 本机管理员操作用的接口（数据管理提供）；没装上时调用会报错，不会悄悄跳过。 */
export function useAdmin(): AdminService {
  return useSlots().admin ?? { forkWorkspace: adminMissing };
}

type FinanceRelatedProps = { kind: 'orders' | 'delivery' | 'arrival'; id: number };
/** 财务段：没有财务查看权限的账号不渲染，也就不下载财务段的包 */
export function FinanceRelatedSlot(props: FinanceRelatedProps) {
  return <FinanceRelatedFor auth={useAuthState()} {...props} />;
}
/** 按传进来的登录状态决定画不画财务段（登录状态由 FinanceRelatedSlot 读） */
export function FinanceRelatedFor({ auth, ...props }: FinanceRelatedProps & { auth: Parameters<typeof canViewFinance>[0] }) {
  const Impl = useSlots().FinanceRelated;
  return Impl && canViewFinance(auth) ? (
    <Suspense fallback={null}>
      <Impl {...props} />
    </Suspense>
  ) : null;
}
export function DataManagementEditorSlot(props: { close: () => void; initialModule?: string }) {
  const Impl = useSlots().DataManagementEditor;
  return Impl ? (
    <Suspense fallback={null}>
      <Impl {...props} />
    </Suspense>
  ) : null;
}
