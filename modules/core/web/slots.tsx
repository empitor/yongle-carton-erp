import { Suspense, createContext, useContext, type ComponentType, type ReactNode } from 'react';
import type { ArchiveResult } from '../shared/index';
import type { OrderHintRow, Receipt, RecordPlan, RelatedData, StockBatchFacts } from './record-slot-data';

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

type DialogEnds = { close(): void; done(message: string): void };
type RecordKey = { id: number; version: number; number?: string; name?: string };
type DeliveryDoc = { id: number; number: string; version: number; status?: string };
export type DocumentExportProps = DialogEnds & (
  | { kind: 'delivery'; doc: DeliveryDoc }
  | { kind: 'purchase'; purchaseIds: number[] }
);
export type CompletionInfoProps = DialogEnds & {
  id: number; version: number; handler: string; notes: string; number?: string; date?: string;
};
export type ReceiptHistoryProps = {
  receipts: readonly Receipt[];
  lineId?: number;
  onCorrect?: (receipt: { flowId: number }) => void;
};
export type Related = {
  data: RelatedData[keyof RelatedData] | null;
  plan: RecordPlan | null;
  error: string;
  canEdit: boolean;
};
type PlanOrder = (row: OrderHintRow & { materialProgress: string }, data: Related['data']) => RecordPlan;
export type ReadRelated = <K extends keyof RelatedData>(kind: K, id: number) => Promise<RelatedData[K]>;
export type RelatedBusinessProps = {
  related: Related;
  children?: ReactNode | ((hint: string) => ReactNode);
} & (
  | { entity: 'orders'; row: OrderHintRow }
  | { entity: 'purchases'; row: { id: number; archived?: boolean } }
);

export type RecordDialog =
  | { type: 'flow'; mode: 'production' | 'delivery'; params: Record<string, string> }
  | { type: 'purchase'; orderId: number; productIds: number[] }
  | { type: 'delivery'; orderIds?: number[]; stockIds?: number[] }
  | { type: 'task'; orderIds?: number[]; products?: { id: number; name: string }[] }
  | { type: 'order-sheet'; purchaseIds: number[] }
  | { type: 'receive'; purchaseId: number };
export type RecordDialogProps = DialogEnds & { dialog: RecordDialog };
type RecordEntity = 'customers' | 'products' | 'orders' | 'suppliers' | 'purchases' | 'stock_items';
type DeletableEntity = RecordEntity | 'arrival' | 'task' | 'production' | 'delivery';
export type RecordLifecycleProps = {
  entity: RecordEntity;
  noun: { noun: string; unit: string };
  action: 'archive' | 'restore';
  rows: RecordKey[];
};

export type Slots = {
  WarehouseDocuments?: ComponentType<{ kind: 'arrival' | 'delivery' }>;
  DeliveryPlan?: ComponentType<DialogEnds & { orderIds?: number[]; stockIds?: number[] }>;
  TaskPlan?: ComponentType<DialogEnds & { orderIds?: number[]; products?: { id: number; name: string }[] }>;
  PurchaseLaunch?: ComponentType<{ orderIds: number[]; productIds?: number[]; close(): void; done?(message: string): void }>;
  BatchReceive?: ComponentType<DialogEnds & { purchaseId?: number; batchId?: number }>;
  ArrivalCorrection?: ComponentType<DialogEnds & { id: number }>;
  CompletionInfoDialog?: ComponentType<CompletionInfoProps>;
  ReceiptHistory?: ComponentType<ReceiptHistoryProps>;
  DocumentExport?: ComponentType<DocumentExportProps>;
  RecordContext?: ComponentType<{ module: string; id: number; label?: string; close(): void }>;
  RecordDialog?: ComponentType<RecordDialogProps>;
  RelatedBusiness?: ComponentType<RelatedBusinessProps>;
  DeleteRecords?: ComponentType<DialogEnds & { module: DeletableEntity; rows: RecordKey[] }>;
  stockBatchFacts?: { read: (id: number, all: boolean) => Promise<StockBatchFacts> };
  related?: { read: ReadRelated; loadOrderPlanner: () => Promise<PlanOrder> };
  recordLifecycle?: (props: RecordLifecycleProps) => Promise<{
    problem: string; tone: 'warning' | 'danger'; failed: { id: number }[]; notice: string;
  }>;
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
  /** 保存内存里的文件（装配：安卓 App 里交给 App 存进手机“下载”）；没填就是交给浏览器下载（modules/core/web/save-file.ts） */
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

type AccountSessionReader = (options?: { signal?: AbortSignal; quiet?: boolean }) => Promise<Response>;
let accountSessionReader: AccountSessionReader | undefined;

/** 账号会话也供组件外的请求入口使用，由启动装配在 React 渲染前填入。 */
export function registerAccountSessionReader(reader: AccountSessionReader) {
  accountSessionReader = reader;
}

export async function readSessionResponse(options?: Parameters<AccountSessionReader>[0]) {
  if (!accountSessionReader) throw new Error('账号会话读取没有装上，请刷新页面后重试。');
  return accountSessionReader(options);
}

const adminMissing = () => Promise.reject(new Error('本机管理入口没有装上，请刷新页面后重试。'));
/** 本机管理员操作用的接口（数据管理提供）；没装上时调用会报错，不会悄悄跳过。 */
export function useAdmin(): AdminService {
  return useSlots().admin ?? { forkWorkspace: adminMissing };
}

export function DataManagementEditorSlot(props: { close: () => void; initialModule?: string }) {
  const Impl = useSlots().DataManagementEditor;
  return Impl ? (
    <Suspense fallback={null}>
      <Impl {...props} />
    </Suspense>
  ) : null;
}

export function WarehouseDocumentsSlot(props: React.ComponentProps<NonNullable<Slots['WarehouseDocuments']>>) {
  const Impl = useSlots().WarehouseDocuments;
  return <SlotContent component={Impl} props={props} />;
}

export function DeliveryPlanSlot(props: React.ComponentProps<NonNullable<Slots['DeliveryPlan']>>) {
  const Impl = useSlots().DeliveryPlan;
  return <SlotContent component={Impl} props={props} />;
}

export function TaskPlanSlot(props: React.ComponentProps<NonNullable<Slots['TaskPlan']>>) {
  const Impl = useSlots().TaskPlan;
  return <SlotContent component={Impl} props={props} />;
}

export function PurchaseLaunchSlot(props: React.ComponentProps<NonNullable<Slots['PurchaseLaunch']>>) {
  const Impl = useSlots().PurchaseLaunch;
  return <SlotContent component={Impl} props={props} />;
}

export function BatchReceiveSlot(props: React.ComponentProps<NonNullable<Slots['BatchReceive']>>) {
  const Impl = useSlots().BatchReceive;
  return <SlotContent component={Impl} props={props} />;
}

export function ArrivalCorrectionSlot(props: React.ComponentProps<NonNullable<Slots['ArrivalCorrection']>>) {
  const Impl = useSlots().ArrivalCorrection;
  return <SlotContent component={Impl} props={props} />;
}

export function CompletionInfoDialogSlot(props: React.ComponentProps<NonNullable<Slots['CompletionInfoDialog']>>) {
  const Impl = useSlots().CompletionInfoDialog;
  return <SlotContent component={Impl} props={props} />;
}

export function ReceiptHistorySlot(props: React.ComponentProps<NonNullable<Slots['ReceiptHistory']>>) {
  const Impl = useSlots().ReceiptHistory;
  return <SlotContent component={Impl} props={props} />;
}

export function DocumentExportSlot(props: React.ComponentProps<NonNullable<Slots['DocumentExport']>>) {
  const Impl = useSlots().DocumentExport;
  return <SlotContent component={Impl} props={props} />;
}

export function RecordContextSlot(props: React.ComponentProps<NonNullable<Slots['RecordContext']>>) {
  const Impl = useSlots().RecordContext;
  return <SlotContent component={Impl} props={props} />;
}

export function RecordDialogSlot(props: React.ComponentProps<NonNullable<Slots['RecordDialog']>>) {
  const Impl = useSlots().RecordDialog;
  return <SlotContent component={Impl} props={props} />;
}

export function RelatedBusinessSlot(props: React.ComponentProps<NonNullable<Slots['RelatedBusiness']>>) {
  const Impl = useSlots().RelatedBusiness;
  return <SlotContent component={Impl} props={props} />;
}

export function DeleteRecordsSlot(props: React.ComponentProps<NonNullable<Slots['DeleteRecords']>>) {
  const Impl = useSlots().DeleteRecords;
  return <SlotContent component={Impl} props={props} />;
}

function SlotContent<P extends object>({ component: Impl, props }: { component?: ComponentType<P>; props: P }) {
  return Impl ? (
    <Suspense fallback={<p role="status">正在打开…</p>}>
      <Impl {...props} />
    </Suspense>
  ) : null;
}
