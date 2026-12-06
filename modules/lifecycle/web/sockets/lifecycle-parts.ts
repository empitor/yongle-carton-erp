/**
 * 插座 lifecycleParts：几家业务页面共用的归档件（客户产品订单、采购库存的列表批量归档恢复，单据流转的归档结果提示，
 * 助手删除确认卡片里的删除影响）。实现在 lifecycle-parts.ts 标注这个类型，用的一方写 typeof lifecycleParts；
 * 验收测试在 modules/lifecycle/tests/sockets/lifecycle-parts.test.ts。
 */
import type { BusinessSlotTypes, RecordKitTypes, UiComponent } from '../../../core/web/index';
import type { DeletionImpactRow } from '../../shared/index.js';

/** 归档还是恢复 */
export type LifecycleAction = 'archive' | 'restore';
/** 一条办没办成：没办成带服务端的原因 */
export type LifecycleResult = { id: number; success: boolean; message?: string };
/** 要归档恢复的一条（带版本号） */
type LifecycleRow = BusinessSlotTypes['RecordLifecycleProps']['rows'][number];

/** 办完怎么说：全办成的页面提示 notice；有没办成的只在列表上方说一次 problem（tone 定颜色），failed 是没办成的几条 */
export type LifecycleOutcome = {
  failed: LifecycleResult[];
  notice: string;
  problem: string;
  tone: 'danger' | 'warning';
};

/** 删除预览里给人看的那部分：影响清单和选了哪类、哪几条 */
export type DeletionPlanView = {
  impact?: DeletionImpactRow[];
  selection?: { module?: string; items?: readonly { id?: unknown }[] };
};

export type LifecycleParts = {
  /** 列表的批量归档恢复（交给 RecordKit.BusinessRecords 的 useLifecycle）：执行走基础插槽 recordLifecycle */
  useRecordLifecycle<R extends LifecycleRow>(
    options: RecordKitTypes['LifecycleOptions'],
  ): { busy: boolean; execute(selection: { action: LifecycleAction; rows: R[] }): void };
  /** 档案和单据归档恢复办完怎么说，同一套说法；nameOf 给没办成的那条起名，unit 是量词 */
  lifecycleOutcome(
    action: LifecycleAction,
    results: LifecycleResult[],
    nameOf: (id: number) => string,
    unit: string,
  ): LifecycleOutcome;
  /** 删除会一起处理哪些记录：人工删除窗和助手的删除确认卡片共用 */
  DeletionImpact: UiComponent<{ plan: DeletionPlanView }>;
};
