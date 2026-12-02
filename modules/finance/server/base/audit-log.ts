/** 财务操作记录页：按操作人、日期（北京时间）、对象、编号筛财务写的审计记录。 */
import { z } from 'zod';
import { dateSchema } from '../../../core/shared/index.js';
import { financeAuditEntities } from '../../shared/index.js';
import { parsePaging } from '../../../core/server/index.js';
import type { Actor } from '../../../core/server/index.js';
import type { Store } from '../../../core/server/index.js';
import { financeActor } from './core.js';
import { id } from './query.js';

/** 对象（表名）最长几个字 */
const ENTITY_MAX = 80;
const filters = z.object({
  actorId: z.string().max(100).optional(),
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  entity: z.string().max(ENTITY_MAX).optional(),
  recordId: id.optional(),
});

export class FinanceAuditLog {
  constructor(private readonly store: Store) {}

  list(actor: Actor | null, rawQuery: unknown) {
    financeActor(actor, 'finance:close');
    // 页面按日期筛（YYYY-MM-DD），按北京时间的日期比较。
    const filter = filters.parse(rawQuery);
    // 财务审计按财务对象筛选，来源表示操作从哪个入口发起。
    return this.store.businessAuditPage({ ...filter, entities: Object.keys(financeAuditEntities) }, parsePaging(rawQuery));
  }
}
