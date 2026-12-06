import type { UiComponent, UiNode } from '../../../core/web/index';
import type { TrackedOrder } from '../../../sales/shared/index.js';
import type { orderNextSteps } from '../../shared/index.js';
import type { RelatedOf } from './overview-web-for-app';

/**
 * 订单、采购单详情的骨架（关联段）要的：关联单据（data，插槽 related 读的那份）、“下一步”（订单的由 related 算，
 * 采购单的由采购库存算，形状一样）、读的时候出的错、能不能办；children 是单据本身，订单的能拿到生产上要注意的一句。
 */
export type RelatedBusinessProps = {
  related: {
    data: RelatedOf[keyof RelatedOf] | null;
    plan: ReturnType<typeof orderNextSteps> | null;
    error: string;
    canEdit: boolean;
  };
  children?: UiNode | ((hint: string) => UiNode);
} & (
  | { entity: 'orders'; row: Pick<TrackedOrder, 'id' | 'status' | 'lines'> & { archived?: boolean } }
  | { entity: 'purchases'; row: { id: number; archived?: boolean } }
);

/** 装配按需加载的今日页，和填进插槽的关联记录窗、详情里的关联段 */
export type OverviewPagesForApp = {
  DashboardPage: UiComponent<object>;
  /** 一条记录的关联记录和修改历史：label 是编号或名称，显示在标题下面 */
  RecordContext: UiComponent<{ module: string; id: number; label?: string; close: () => void }>;
  RelatedBusiness: UiComponent<RelatedBusinessProps>;
};
