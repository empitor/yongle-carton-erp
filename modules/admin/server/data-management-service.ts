import { randomUUID } from 'node:crypto';
import { z, ZodError } from 'zod';
import type { Store } from '../../core/server/index.js';
import type { Actor } from '../../core/server/index.js';
import { requireLocalAdministrator, registries } from '../../core/server/index.js';
import { flowEntity } from '../../flow/shared/index.js';
import { salesForAdmin } from '../../sales/server/index.js';
import { isRecord, today } from '../../core/shared/index.js';
import { dataManagementTemplate, managementSchemas } from '../shared/index.js';
import { audit, viaEntry } from '../../core/server/index.js';
import { lifecycleForAdmin } from '../../lifecycle/server/index.js';
import { operationsForAdmin } from '../../operations/server/index.js';
import { flowForAdmin } from '../../flow/server/index.js';
import { AppError, failureMessage } from '../../core/server/index.js';
import { inSavepoint, operationRequest, replayRequest, saveRequest } from '../../core/server/index.js';
import { orderLinesPriceEdit, readableIssues, wholeRecordWithout } from './record-edit-rules.js';
import {
  ManagedRecords, isFlowModule, type AdminDocuments, type AdminEntries, type Listed, type ListPage, type ListQuery, type ManagedModule, type Selected,
} from './managed-records.js';
import { ManagedSaves, type Origin } from './managed-save.js';
import { assistantCommand, convertedPatches, convertsDimensions } from './dimension-conversion.js';

registries.operationLabels.register('数据管理', {
  actions: [
    ['POST', /^\/management\/execute$/, '数据管理执行'],
    ['POST', /^\/management\/reset$/, '初始化数据'],
  ],
  resources: [['/management', '数据管理']],
});

/** 页面发来的命令多认一项 entry，助手的多认一项 dimensionPolicy（dimension-conversion.ts 的 assistantCommand）。 */
type Command = z.infer<typeof managementSchemas.pageCommand> & Pick<z.infer<typeof assistantCommand>, 'dimensionPolicy'>;
/** 数据管理列表：模块、新建模板、这一页的记录（显示用的 record 和编辑窗用的 input）和条数 */
type Managed<M extends ManagedModule = ManagedModule> = {
  module: M;
  template: ReturnType<typeof dataManagementTemplate<M>>;
} & ListPage<Listed<M>>;
/** 一次命令：校验过的命令、办事的账号（数据管理窗口发来的已标上入口）、从哪来 */
type Run = { v: Command; actor: Actor; origin: Origin };
/** 选中的一条：编号和看到时的版本 */
type Item = Command['items'][number];
/**
 * 上次办完的结果（同一请求再来时原样交回）：模块、动作、条数，和每条的结果
 * （各模块保存、单据流转、归档给的，原样存成 JSON，这里只核对是 JSON，不再逐种核对）
 */
const priorResult = z.object({
  module: managementSchemas.command.shape.module,
  action: managementSchemas.command.shape.action,
  count: z.number().int().nonnegative(),
  results: z.array(z.json()),
});
/** 数据管理命令收到删除时的说法：删除只有删除功能一条路（页面的删除窗、助手的删除命令，都先看会一起处理的记录） */
const DELETE_ELSEWHERE = '数据管理命令不办删除，删除请用删除功能（先看会一起处理的记录，再确认删除）。';
/** 审计挂在哪张表上：单据记 flow_<模块>（和单据流转、删除记的一样，单据的修改历史按它查），别的模块就是表名 */
const auditEntity = (module: ManagedModule) => (isFlowModule(module) ? flowEntity(module) : module);
/** 归档、恢复哪几条：编号和看到时的版本 */
type ArchiveBody = { action: 'archive' | 'restore'; acknowledged: true; items: { id: number; version?: number }[] };

/**
 * 归档、恢复（单据和档案同一份做法，modules/core/server/records/archive.ts），有一条没办成就 409：
 * 数据管理命令和助手的归档、恢复（records.propose_lifecycle）共用
 */
export function archiveRecords(store: Store, module: ManagedModule, body: ArchiveBody, actor: Actor) {
  return lifecycleForAdmin.archivedOrConflict(
    isFlowModule(module) ? flowForAdmin.archiveFlowDocuments(store, body, actor) : lifecycleForAdmin.changeLifecycle(store, module, body, actor),
  );
}

export class DataManagementService {
  readonly ops: AdminEntries;
  readonly flow: AdminDocuments;
  /** 数据管理和助手共用的记录读取入口。 */
  readonly records: ManagedRecords;
  /** 保存一条（各模块自己的保存服务） */
  readonly saves: ManagedSaves;
  constructor(readonly store: Store) {
    this.ops = operationsForAdmin.entries(store);
    this.flow = flowForAdmin.documents(store);
    this.records = new ManagedRecords(store, operationsForAdmin.stock(store), this.flow);
    this.saves = new ManagedSaves(store, this.ops, this.flow);
  }
  /**
   * 一个模块的新建模板和记录（含归档的）：给了页码只组装这一页，按关键字搜（名称、单号、客户名、供应商名、内部编号）；不给页码是全部筛出来的（助手读整个模块）。
   * 模块写死的调用拿到这个模块的记录类型
   */
  list<M extends ManagedModule>(module: M, who: Actor | null | undefined, query?: ListQuery): Managed<M>;
  list(module: string, who: Actor | null | undefined, query?: ListQuery): Managed;
  list(module: string, who: Actor | null | undefined, query: ListQuery = {}): Managed {
    requireLocalAdministrator(who);
    const checked = managementSchemas.command.shape.module.parse(module);
    return {
      module: checked,
      template: dataManagementTemplate(checked, today()),
      ...this.records.page(checked, query),
    };
  }
  /** 编辑窗的关联候选（只要显示用的 record）：按编号补读当前选着的几条，或按单号、名称搜最新的一页 */
  refs(module: ManagedModule, who: Actor | null | undefined, query: { q?: string; ids?: readonly number[] }) {
    requireLocalAdministrator(who);
    return { module, records: this.records.candidates(module, query) };
  }
  /**
   * 执行一条数据管理命令：在一个事务里逐条办（create、applyAction），每条记审计，最后存防重放回执。
   * 同一请求编号再来原样返回。删除不在这里（命令结构里没有 delete），页面和助手都走删除引擎的 /deletions/execute。
   * 改产品、库存品的尺寸单位先按原单位换算长宽高（dimension-conversion.ts；换算不了就拒绝，不算办失败）。
   */
  execute(
    raw: unknown,
    who: Actor | null | undefined,
    binding: string,
    origin: Origin = 'management-ui',
  ) {
    const admin = requireLocalAdministrator(who);
    // 删除不在命令结构里：直接调接口带 delete 的，说一句中文告诉去哪删，不回英文的校验原文
    if (isRecord(raw) && raw.action === 'delete') throw new AppError(DELETE_ELSEWHERE);
    const schema = origin === 'management-ui' ? managementSchemas.pageCommand : assistantCommand;
    const v: Command = schema.parse(raw);
    // 从数据管理窗口发来的（只有页面发来的命令认这个标记，助手的命令里没有这一项，带了也被拒收）：
    // 数据管理这个入口在这里标上，下层服务（单据流转、归档……）记的审计也都是数据管理；助手发来的账号已由助手入口标好
    const actor = v.entry ? viaEntry(admin, v.entry) : admin;
    if (!binding) throw new AppError('会话无效。', 403);
    if ((v.action === 'create') !== !v.items.length)
      throw new AppError('创建不选择旧记录，其他操作必须明确选定记录。');
    if (new Set(v.items.map((i) => i.id)).size !== v.items.length) throw new AppError('记录重复。');
    // 查和办分开：同号的重试、换了内容的拒绝不算办失败，不记失败审计
    const request = operationRequest('data-management', v.requestId, actor, { origin, ...v }, binding);
    const prior = replayRequest(this.store, request, priorResult);
    if (prior !== undefined) return prior;
    const ids = v.items.map((i) => i.id);
    const converted = convertsDimensions(v, origin) ? { ...v, patches: convertedPatches(v, this.records.selected(v.module, ids)) } : v;
    const run: Run = { v: converted, actor, origin };
    try {
      return inSavepoint(this.store.db, () => saveRequest(this.store, request, this.runCommand(run), priorResult));
    } catch (e) {
      throw this.failed(run, e);
    }
  }
  /**
   * 新建一条，或对选中的每一条办这条命令（各记一条审计）。外键由连接上的 foreign_keys 每句当场查（这条路上没有
   * defer_foreign_keys），不再事后整库 foreign_key_check：一年量单次 200 毫秒以上，还会把别处的老问题算成这次失败
   */
  private runCommand(run: Run) {
    const { v } = run;
    const results = v.action === 'create' ? [this.create(run)] : this.applyAll(run);
    return { module: v.module, action: v.action, count: results.length, results };
  }
  /** 新建一条，审计挂在新记录上 */
  private create(run: Run) {
    const { v, actor, origin } = run;
    const created = this.saves.save(
      { module: v.module, actor, origin, confirmDistinct: v.confirmDistinct },
      undefined,
      v.patch,
      v.patch,
    );
    audit(this.store, actor, {
      action: v.action,
      entity: auditEntity(v.module),
      id: created.id,
      document: { reason: v.reason, result: created, requestId: v.requestId, origin },
    });
    return created;
  }
  /** 对选中的每一条办这条命令：看到时的版本对不上就整批拒绝；每条记审计（改之前的样子和结果） */
  private applyAll(run: Run) {
    const { v, actor, origin } = run;
    const all = this.records.selected(
      v.module,
      v.items.map((i) => i.id),
    );
    return v.items.map((item) => {
      const selected = all.get(item.id);
      if (!selected || selected.record.version !== item.version)
        throw new AppError('记录已变化，请刷新。', 409);
      const result = this.applyAction(run, item, selected);
      audit(this.store, actor, {
        action: v.action,
        entity: auditEntity(v.module),
        id: item.id,
        document: { reason: v.reason, before: selected.record, result, requestId: v.requestId, origin },
      });
      return result;
    });
  }
  /**
   * 办失败：记一条失败审计，交出要抛的错。页面发来的校验没过换成通顺的中文整句（readableIssues）；
   * 助手发来的照旧交出原始校验结果，助手按每个字段的路径告诉模型缺什么（modules/assistant/server/manager.ts）
   */
  private failed({ v, actor, origin }: Run, e: unknown) {
    const failure =
      origin === 'management-ui' && e instanceof ZodError ? new AppError(readableIssues(e.issues, v.module)) : e;
    audit(this.store, actor, {
      action: 'failed-' + v.action,
      entity: auditEntity(v.module),
      id: null,
      document: {
        requestId: v.requestId,
        origin,
        items: v.items,
        message: failureMessage(failure, '本机管理员数据修改 ' + v.module + ' ' + v.action, '校验失败'),
      },
    });
    return failure;
  }
  /**
   * 对选中的一条记录办这条命令（新建在 create 里）：改、单据的确认/撤销/取消/归档、档案的归档恢复。
   * 出入库、盘点不在这里：数据管理打开和库存页同一个“出入库 / 盘点”窗口，走 /warehouse/items/:id/move。
   */
  private applyAction(run: Run, item: Item, selected: Selected) {
    const { v, actor } = run;
    if (v.action === 'update') return this.update(run, item, selected);
    if (isFlowModule(v.module)) {
      if (v.action === 'confirm') {
        const preview = this.flow.preview(item.id, actor);
        return this.flow.confirm(
          item.id,
          { previewDigest: preview.previewDigest, requestId: randomUUID(), acknowledged: true },
          actor,
        );
      }
      if (v.action === 'reverse')
        return this.flow.reverse(item.id, { version: item.version, reason: v.reason, acknowledged: true }, actor);
      if (v.action === 'cancel')
        return this.flow.cancel(item.id, { version: item.version, reason: v.reason, acknowledged: true }, actor);
    }
    if (v.action === 'archive' || v.action === 'restore') {
      return archiveRecords(this.store, v.module, { action: v.action, acknowledged: true, items: [item] }, actor);
    }
    throw new AppError('该模块不支持此操作。');
  }
  /** 改一条：补丁盖到编辑窗内容上；改价先按 modules/sales/server/price-edit.ts 的 priceEdit 判断补丁的意思，再交给保存（chosenExact 同一套规则） */
  private update({ v, actor, origin }: Run, item: Item, selected: Selected) {
    const before = selected.record,
      input = selected.input;
    const patch = { ...v.patch, ...v.patches?.[String(item.id)] };
    // 产品的记录才有参考单价（priceCents）
    const price =
      v.module === 'products' && 'priceCents' in before
        ? salesForAdmin.productPricePatch(patch, before, wholeRecordWithout(patch, input, 'priceExact'))
        : {};
    const lines =
      v.module === 'orders' && Array.isArray(patch.lines)
        ? { lines: orderLinesPriceEdit(patch.lines, before, input) }
        : {};
    return this.saves.save(
      { module: v.module, actor, origin, current: { input, record: before }, confirmDistinct: v.confirmDistinct },
      item.id,
      { ...input, ...patch, ...price, ...lines, version: item.version },
      patch,
    );
  }
}
