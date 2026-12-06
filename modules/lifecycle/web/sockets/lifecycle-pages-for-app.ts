/**
 * 插座 lifecyclePagesForApp：装配从 pages.ts 按需加载的归档页和删除窗（删除窗填进基础插槽 DeleteRecords；
 * 两个都用删除归档的业务规则，装配只经 src/deletion-rules.ts 的 loadWithDeletionRules 加载）。
 * 实现在 lifecycle-pages.ts 标注这个类型；验收测试在 modules/lifecycle/tests/sockets/lifecycle-pages-for-app.test.ts。
 */
import type { UiComponent } from '../../../core/web/index';
import type { DeletionApi, FlowKind, RecordEntity } from '../../shared/deletion-business.js';

/** 归档页看哪一类：档案或订单（entity），单据时 flow 是哪种单据 */
export type TrashSelection = { entity: RecordEntity; flow: FlowKind | null };
/** 要删的一条：编号和版本号；单据带状态（还没核对的不用再输密码），名字用单号或名称 */
export type DeletableRow = { id: number; version: number; status?: string; number?: string; name?: string };
/** 能删的记录种类（和数据管理同一套模块名） */
export type DeletionModule = DeletionApi['POST /deletions/preview']['body']['module'];

export type LifecyclePagesForApp = {
  /** 归档页顶上选看哪一类；列表由装配按选的种类放各业务页 */
  TrashPage: UiComponent<{ selection: TrashSelection; change(value: TrashSelection): void }>;
  /** 删除窗：先查会一起处理的记录，确认后删；删完 done 带一句给人看的结果 */
  DatabaseDeleteDialog: UiComponent<{ module: DeletionModule; rows: DeletableRow[]; close(): void; done(message: string): void }>;
};
