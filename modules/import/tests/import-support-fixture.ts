// 识别导入模块主人夹具：向共享测试夹具暴露默认提示词预设、工作区记录构造、导入执行记录（import_executions）读写与配置库初始化，避免跨模块直接引用内部文件或直接 SQL。
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { count, many, one, parseStoredJson, type Store } from '../../core/server/index.js';
import { rows } from '../schema/rows.js';
import { ImportRepository } from '../server/repository.js';
import type { Workspace } from '../server/workspace-document.js';

export { defaultPromptPreset } from '../server/default-prompts/sales-order.js';
export { supplierDefaultPreset } from '../server/default-prompts/supplier-delivery.js';
/** 识别导入按客户名找客户（只剩本模块用，不在出口）：跨模块测试核对“认得出哪位客户”用 */
export { resolveImportCustomer } from '../server/customer-resolution.js';
/** 订单识别的表（只有服务端用，不在出口）：跨模块测试拿它造识别结果、造模型交回不合格的表 */
export { draftFromForm, orderFormSchema } from '../server/order-form.js';
/** 识别结果页的对照起点（只有页面用，不在出口）：跨模块测试拿它造客户、产品对照 */
export { emptyImportMapping } from '../web/empty-mapping.js';

/** 导入记录里删除测试要看的：永久删除时记下的是哪次删除、谁删的（别的键原样留着） */
const markedReceipt = z.looseObject({
  permanentDeletion: z.looseObject({ requestId: z.string(), actorId: z.string() }).optional(),
});

/** 写入一条挂在指定订单上的导入执行记录，供删除规则测试验证解除引用与标记 */
export function seedImportExecution(store: Store, id: string, orderId: number) {
  store.db
    .prepare(
      'INSERT INTO import_executions(id,source_id,file_hash,fingerprint,order_id,actor_id,created_at,document) VALUES(?,?,?,?,?,?,?,?)',
    )
    .run(
      id,
      'src-' + id,
      'hash-' + id,
      'fp-' + id,
      orderId,
      'tester',
      '2026-11-01T00:00:00.000Z',
      JSON.stringify({
        orderId,
        fileName: '虚构订单.xlsx',
        at: '2026-11-01T00:00:00.000Z',
        actor: { id: 'tester', name: '虚构导入员' },
        sourceId: 'src-' + id,
      }),
    );
}

/** 读一条导入执行记录的订单引用和解析后的文档 */
export function readImportExecution(store: Store, id: string) {
  const r = one(
    store.db,
    rows.import_executions.pick({ order_id: true, document: true }),
    'SELECT order_id,document FROM import_executions WHERE id=?',
    id,
  );
  if (!r) throw new Error('测试数据：没有导入记录 ' + id);
  return {
    orderId: r.order_id,
    doc: parseStoredJson(markedReceipt, r.document, 'import_executions.document（' + id + '）'),
  };
}

/** 打开并关闭一次识别工作区库，用于备份/恢复测试初始化并登记该配置库位置。 */
export function touchImportWorkspaceDb(file: string) {
  new ImportRepository(file).close();
}

/** 直接写进工作区库的一份工作区：给的几栏以外按刚上传、还没识别的填（和 WorkspaceStore.upload 写的一样） */
export function workspaceRecord(fields: Pick<Workspace, 'id' | 'fileHash' | 'revision'> & Partial<Workspace>): Workspace {
  return {
    fileName: '',
    size: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    parsed: { format: 'pdf' },
    draft: null,
    evaluation: null,
    changes: [],
    canUndo: false,
    history: [],
    audits: [],
    task: { state: 'uploaded' },
    mode: 'order',
    arrivalDocId: null,
    arrivalSourceId: null,
    promptVersion: 'fixture',
    ...fields,
  };
}

/** 导入执行记录（import_executions）全部列，按写入顺序；条数用 .length，按订单找用 .find((r) => r.order_id === id) */
export const importExecutionRows = (store: Store) =>
  many(store.db, rows.import_executions, 'SELECT * FROM import_executions ORDER BY rowid');


/** 工作区库（按路径打开的 workspaces.sqlite）里这个工作区有几行（0 或 1）：核对归档后还在、永久删除后真删了 */
export function workspaceRowCount(file: string, id: string) {
  const db = new DatabaseSync(file);
  try {
    return count(db, 'SELECT COUNT(*) FROM workspaces WHERE id=?', id);
  } finally {
    db.close();
  }
}

/**
 * 写入一份工作区正式导入出某张订单的导入记录，只填按工作区查导入记录时读的几项（工作区编号、订单编号和单号）：
 * 给收件箱、助手测“转订单的收件看得到单号”，不走整套识别导入。
 */
export function seedWorkspaceImport(store: Store, sourceId: string, order: { id: number; number: string }) {
  store.db
    .prepare(
      'INSERT INTO import_executions(id,source_id,file_hash,fingerprint,order_id,actor_id,created_at,document) VALUES(?,?,?,?,?,?,?,?)',
    )
    .run(
      'execution-' + sourceId,
      sourceId,
      'hash-' + sourceId,
      'fp-' + sourceId,
      order.id,
      'tester',
      '2026-12-04T09:00:00Z',
      JSON.stringify({ orderId: order.id, orderNumber: order.number }),
    );
}
