import { resolve } from 'node:path';
import { workspaceEditSchema, workspaceMappingSchema, workspaceRevisionSchema } from '../shared/index.js';
import type { AiProgress } from '../../ai/shared/index.js';
import type { ProviderTokenUsage } from '../../ai/server/index.js';
import { changeArchive, isLocalAdministrator } from '../../core/server/index.js';
import type { Actor, Store } from '../../core/server/index.js';
import { WorkspaceStore, type WorkspaceOptions } from './workspace-store.js';
import * as files from './workspace-files.js';
import { applyDraftOperations, applyMapping, undoDraftEdit } from './order-draft-edits.js';
import { OrderRecognition } from './order-recognition.js';
import { validateMapping } from './business-links.js';
import { findOwnImports, importSourcesOf } from './import-records.js';

/**
 * 识别导入对外的总入口（路由、助手、收件箱、数据管理都用它）。
 * 工作区存储在 WorkspaceStore；这里接上归档和永久删除（workspace-files.ts）、
 * 订单识别结果的修改（order-draft-edits.ts）和订单识别（order-recognition.ts）。
 */
export class ImportManager extends WorkspaceStore {
  private recognition: OrderRecognition;
  constructor(options: WorkspaceOptions) {
    super(options);
    // 搬不回原处的几份一直算正在删除（打不开、存不了，再初始化被拦下），等下次重启再搬
    for (const id of files.repairWorkspaceFiles(this.options.directory, this.repo)) this.deleting.add(id);
    this.recognition = new OrderRecognition(this);
  }
  get archiveDirectory() {
    return resolve(this.options.archiveDirectory);
  }
  // —— 归档和永久删除（软删除只有归档一种） ——
  /** 页面上的归档、恢复（批量，和单据、档案同一个写法） */
  changeArchive(raw: unknown, who: Actor | null | undefined) {
    return changeArchive(raw, who, files.workspaceArchiveTarget(this));
  }
  /** 永久删除（批量，只给本机管理员）：AI 导入页、数据管理、助手都走它 */
  deleteMany(raw: unknown, who: Actor) {
    return files.deleteMany(this, raw, who);
  }
  /** 初始化：全部工作区先搬到一旁，办成了再真删（workspace-files.ts 的 stageAllWorkspaces） */
  stageAllWorkspaces(who: Actor) {
    return files.stageAllWorkspaces(this, who);
  }
  clearArchive(who: Actor) {
    return files.clearArchive(this.archiveDirectory, who);
  }
  forkWorkspace(id: string, who: Actor) {
    return files.forkWorkspace(this, id, who);
  }
  // —— 订单识别结果的修改 ——
  mapping(id: string, raw: unknown, who?: Actor | null) {
    const v = workspaceMappingSchema.parse(raw),
      w = this.load(id);
    this.check(w, v.expectedRevision, isLocalAdministrator(who));
    applyMapping(w, v.mapping, (m) => validateMapping(this.options.store, m));
    this.save(w, v.expectedRevision, 'mapping');
    return this.view(w);
  }
  edit(id: string, raw: unknown, origin: 'manual' | 'ai' = 'manual', who?: Actor | null) {
    const input = workspaceEditSchema.parse(raw),
      w = this.load(id);
    this.check(w, input.expectedRevision, isLocalAdministrator(who));
    const changes = applyDraftOperations(w, input.operations, origin);
    this.save(w, input.expectedRevision, origin === 'ai' ? 'assistant-edit' : 'manual-edit', changes);
    return this.view(w);
  }
  undo(id: string, raw: unknown, who?: Actor | null) {
    const { expectedRevision } = workspaceRevisionSchema.parse(raw),
      w = this.load(id);
    this.check(w, expectedRevision, isLocalAdministrator(who));
    const changes = undoDraftEdit(w);
    this.save(w, expectedRevision, 'undo', changes);
    return this.view(w);
  }
  // —— 订单识别 ——
  analyze(
    id: string,
    raw: unknown,
    onProgress?: (event: AiProgress) => void,
    actor?: { id: string; name: string } | null,
    onUsage?: (usage: ProviderTokenUsage) => void,
  ) {
    return this.recognition.analyze(id, raw, onProgress, actor, onUsage);
  }
  enqueue(id: string, raw: unknown, actor?: { id: string; name: string } | null) {
    return this.recognition.enqueue(id, raw, actor);
  }
  /**
   * 导入记录的读法（收件箱查转订单的收件建出的订单；工作区删了导入记录照样在）。
   * 只读业务库，不用识别工作区，所以按库给：页面的路由和助手都由它建 InboxService。
   */
  static importRecords(store: Store) {
    return {
      /** 这几份工作区各自导入出的订单，按工作区编号 */
      importedOrders: (workspaceIds: readonly string[]) => findOwnImports(store, workspaceIds),
      /** 导入出这张订单的工作区编号 */
      importSources: (orderId: number) => importSourcesOf(store, orderId),
    };
  }
}
