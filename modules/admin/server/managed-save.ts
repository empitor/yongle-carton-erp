import type { Actor, Store } from '../../core/server/index.js';
import { AppError, reviewedAssistantGrant } from '../../core/server/index.js';
import { dataManagementNoCreate } from '../shared/managed-fields.js';
import { managedAdapters, type ManagedModule } from './record-adapters.js';
import type { ManagedSave, ReviewedSave } from './record-adapter-types.js';
import { editedKeys, rejectedFields, unknownFields, type Current } from './input-fields.js';
import { rejectionText } from './field-rejection.js';
// 数据管理保存一条：先校验补丁里只有这个模块认得的字段，再交给各模块自己的保存服务（记录适配的 save，DataManagementService 用）。

/** 命令从哪来：数据管理窗口和借它的页面，或者人确认过的助手卡片 */
export type Origin = ManagedSave['origin'];
/**
 * 人确认过的助手卡片交给各模块保存的：执行器在这里现发确认卡片凭据（助手的 records.propose_save、数据管理命令都经这里，
 * 全仓只有这里发），客户产品订单只转交给保存服务核对。confirmDistinct 是产品按“是另一个产品”提交
 */
export const reviewedHow = (actor: Actor, confirmDistinct?: boolean): ReviewedSave => ({
  actor,
  origin: 'management-assistant',
  approval: reviewedAssistantGrant(actor.id),
  confirmDistinct,
});
/** 数据管理命令交给各模块保存的（ManagedSave）：助手卡片来的见 reviewedHow，数据管理窗口来的不带凭据 */
const saveHow = (actor: Actor, origin: Origin, confirmDistinct?: boolean): ManagedSave =>
  origin === 'management-assistant' ? reviewedHow(actor, confirmDistinct) : { actor, origin, confirmDistinct };
/** 保存一条要的：哪个模块、谁办的（数据管理窗口发来的已标上入口）、从哪来，改的时候还有手里的那条（新建没有） */
type SaveContext = {
  module: ManagedModule;
  actor: Actor;
  origin: Origin;
  confirmDistinct?: boolean;
  current?: Current;
};

export class ManagedSaves {
  constructor(readonly store: Store) {}
  /**
   * 保存一条（新建时 id 为空）：先按这个模块的录入规则校验，再查补丁里有没有它不收的栏目（不管在第几层：
   * 明细、纸板资料里多出来的一样拦，不然保存成功却悄悄少了这几项）。读出来的记录本来就带的栏目（已发数量、金额这类
   * 系统算出来的）照原样带回来放过，改了值或根本不认识的才拦。已生效的单据先看改了哪些录入的栏目（照原样带回的不算）：
   * 只改说明的走说明编辑，动了明细、日期这类的说请用更正（不说成改了算出来的栏目）。最后交给各模块自己的保存
   */
  save(
    { module, actor, origin, current, confirmDistinct }: SaveContext,
    id: number | undefined,
    input: Record<string, unknown>,
    patch: Record<string, unknown>,
  ) {
    const adapter = managedAdapters[module];
    adapter.parse(input);
    const info = this.checkedInfoPatch({ module, current }, id, patch);
    if (info && id && adapter.info) return adapter.info.save(this.store, id, { expectedVersion: input.version, ...info }, actor);
    // 单据：完工单不能在这里新建
    const noCreate = dataManagementNoCreate[module];
    if (!id && noCreate) throw new AppError(noCreate, 409);
    return adapter.save(this.store, saveHow(actor, origin, confirmDistinct), id, input, patch);
  }
  /**
   * 说明编辑的栏目由现有说明接口核对，待核对单据仍只收录入结构里的栏目。
   * 改单据之前先看能不能改（适配的 info.only）：待核对的单据和生产任务照常改；已生效的只改说明（备注这类）的走说明编辑，
   * 改了明细、日期这类要用更正，已撤销、已取消、已被更正替代的不再改。
   */
  private checkedInfoPatch(
    { module, current }: Pick<SaveContext, 'module' | 'current'>,
    id: number | undefined,
    patch: Record<string, unknown>,
  ) {
    const adapter = managedAdapters[module];
    const schema = adapter.inputSchema;
    const fields = adapter.info?.fields ?? [];
    const extra = new Set(unknownFields(patch, schema).flatMap((p) => (p.length === 1 ? [p[0]] : [])));
    const edits = editedKeys(patch, current).filter((key) => !extra.has(key) || fields.includes(key));
    const infoEdit = adapter.info && id ? adapter.info.only(this.store, id, edits) : false;
    const candidate = infoEdit ? Object.fromEntries(Object.entries(patch).filter(([key]) => !fields.includes(key))) : patch;
    const { changed, unknown } = rejectedFields(candidate, schema, current?.record);
    if (changed.length || unknown.length) throw new AppError(rejectionText(module, { changed, unknown }));
    return infoEdit ? Object.fromEntries(edits.map((key) => [key, patch[key]])) : undefined;
  }
}
