import type { WorkbenchApi } from '../shared/index.js';
import { call } from '../../core/web/index';

const workbench = call<WorkbenchApi>();

/** 经营概况的查询参数 */
export type DashboardQuery = NonNullable<WorkbenchApi['GET /dashboard']['query']>;
/** 今日待办 */
export const loadToday = () => workbench('GET /business/today');

/** 经营概况：按客户、统计日期 */
export const loadDashboard = (query: DashboardQuery) => workbench('GET /dashboard', { query });

type Related = WorkbenchApi['GET /business/:entity/:id/related']['response'];
/** 订单、采购单各自的关联单据：订单带唛头和生产送货，采购单带到货记录 */
type RelatedOf = { orders: Extract<Related, { marks: unknown }>; purchases: Extract<Related, { arrivals: unknown }> };
const relatedOf: { [E in keyof RelatedOf]: (related: Related) => RelatedOf[E] | null } = {
  orders: (related) => ('marks' in related ? related : null),
  purchases: (related) => ('arrivals' in related ? related : null),
};
export const supportsRelated = (entity: string): entity is keyof RelatedOf => Object.hasOwn(relatedOf, entity);

/** 订单、采购单的关联单据（生产任务、送货、采购、到货、库存）：算“下一步”和详情里的关联列表用 */
export async function readRelated<E extends keyof RelatedOf>(entity: E, id: number) {
  const related = relatedOf[entity](await workbench('GET /business/:entity/:id/related', { params: { entity, id } }));
  if (!related) throw new Error('读到的关联单据和这张单对不上，请刷新页面再试。');
  return related;
}

/** 一条记录的关联记录和修改历史（和助手查修改历史同一个接口） */
export const readRecordContext = (module: string, id: number) =>
  workbench('GET /business/:module/:id/context', { params: { module, id } });
