import { z } from 'zod';
import { Store, InputError, ConflictError, many, notFound, one, onceByRequest, operationRequest } from '../../core/server/index.js';
import { fileRow, itemRow, itemView, listInbox } from './item-list.js';
import { inboxOrders, type InboxImportLinks } from './item-orders.js';
import { storeIncoming } from './incoming.js';
import type { Actor } from '../../core/server/index.js';
import { audit, inSavepoint, requirePermission } from '../../core/server/index.js';
import { AppError } from '../../core/server/index.js';
import {
  inboxConvertSchema,
  inboxFilterSchema,
  inboxStatusSchema,
  type ConvertedKind,
  type InboxIncoming,
  type InboxItem,
} from '../shared/index.js';
import { inboxOrderSchema, type InboxNewOrder } from '../shared/inbox.js';

/** 转入后拿到的识别任务：收件箱只看编号、版本和识别类型（类型只拿来和要转的比，不管有哪几种） */
type ImportWorkspaceRef = { id: string; revision: number; mode: string };
/** 转入 AI 导入只用上传和切换类型（装配传入，避免收件箱反向依赖整个导入模块） */
export type InboxImportUpload = {
  upload(
    buffer: Buffer,
    fileName: string,
    isolate?: boolean,
    mode?: ConvertedKind,
  ): Promise<{ workspace: ImportWorkspaceRef; duplicate?: boolean }>;
  setMode(id: string, raw: unknown): ImportWorkspaceRef;
};
/**
 * 从收件新建订单用的订单保存入口（装配传入，收件箱不引订单模块）。
 * 订单内容的校验、权限、请求号防重复和订单审计都归它管，收件箱只拿编号、单号和版本号。
 */
export type InboxOrderTarget = {
  create(order: Record<string, unknown>, actor: Actor): InboxNewOrder;
};
/** 改成什么状态：手工改的不带转成了什么，转入 AI 导入（toImport）带上识别类型和任务编号 */
type StatusChange = z.output<typeof inboxStatusSchema> & { convertedKind: ConvertedKind | null; convertedRef: string | null };
/** 防重复记录里存的新订单（重试时按它回） */
const newOrderSchema = z.object({ id: z.number(), number: z.string(), version: z.number() });
type ItemRow = z.infer<typeof itemRow>;
/** 已经不是待处理的收件为什么不能再新建订单 */
function notPendingReason(row: ItemRow) {
  if (row.status === 'ignored') return '这条收件已忽略，没有建订单；要建请先恢复待处理。';
  if (row.converted_ref) return '这条收件已转入 AI 导入，没有再建订单。';
  // 以前先建单、后标记的收件也是这样（没记是哪张），所以不说有没有建过
  return '这条收件已标为已处理；要建订单请先恢复待处理。';
}
/** 账号的读法（账号模块出口的 AuthManager 就是它；装配传入，收件箱不引账号模块） */
export type InboxAccounts = { listAccounts(): readonly { id: string; name: string }[] };
/** 处理人的账号删掉了：名字这样写（和账号模块的登录记录同一个说法） */
const DELETED_ACCOUNT = '已删除的账号';
/**
 * 收件箱的读写（页面的路由、助手、数据管理都用它）。records 是识别导入的导入记录读法（item-orders.ts 的 InboxImportLinks），
 * 必须给：转订单（AI）导入出的订单靠它查，哪个入口读到的收件 order 都一样。
 * accounts 是账号的读法，处理人的编号在这里换成名字：页面的路由和助手看收件的工具给；助手只往收件箱放东西、转进 AI 导入、
 * 出转入卡片的三处（extra-tools.ts、order-import-intake.ts、workflow-cards.ts）还没接，那里的 handledByName 是 null。
 */
export class InboxService {
  constructor(
    private store: Store,
    private records: InboxImportLinks,
    private accounts?: InboxAccounts,
  ) {}
  /** 一批收件行整理成视图：建出的订单、处理人的名字按这一批一起查 */
  private views(rows: ItemRow[]): InboxItem[] {
    const orders = inboxOrders(this.store, rows, this.records),
      names = this.accounts && new Map(this.accounts.listAccounts().map((a) => [a.id, a.name]));
    const nameOf = (id: string | null) => (id === null || !names ? null : names.get(id) ?? DELETED_ACCOUNT);
    return rows.map((r) => itemView(r, orders.get(r.id) ?? null, nameOf(r.handled_by)));
  }
  private row(id: number) {
    return one(this.store.db, itemRow, 'SELECT * FROM inbox_items WHERE id=?', id) ?? notFound('收件不存在');
  }
  /** 存一条收件（收过的不重复存），回它的视图 */
  ingest(input: InboxIncoming) {
    return this.get(storeIncoming(this.store, input));
  }
  get(id: number) {
    return this.views([this.row(id)])[0];
  }
  list(filters: z.input<typeof inboxFilterSchema> = {}, query: unknown = {}) {
    return listInbox(this.store.db, filters, query, (rows) => this.views(rows));
  }
  /** 这张订单是从哪几条收件来的：直接新建的，和转订单（AI）后由导入记录记着导入出这张订单的 */
  byOrder(orderId: number) {
    const sources = this.records.importSources(orderId);
    return this.views(
      many(
        this.store.db,
        itemRow,
        'SELECT * FROM inbox_items WHERE order_id=? OR converted_ref IN (SELECT value FROM json_each(?)) ORDER BY id',
        orderId,
        JSON.stringify(sources),
      ),
    );
  }
  file(id: number) {
    const row = one(
      this.store.db,
      fileRow,
      'SELECT i.file_name,i.file_mime,f.content FROM inbox_items i JOIN inbox_files f ON f.sha256=i.file_sha256 WHERE i.id=?',
      id,
    );
    if (!row) return notFound('文件不存在');
    // 有原件的收件一定写了文件名和类型（ingest 一起写）
    return { name: row.file_name ?? '', mime: row.file_mime ?? '', content: row.content };
  }
  /**
   * 把收件转给 AI 导入：沿用原上传流程，原件、哈希和重复检查由它负责，不触发识别。
   * 页面和助手都走这里；已转过的直接返回原任务，重复点击不会再建一份。
   * 拿到的任务类型必须和要转的类型一致才标记已转，否则收件保持待处理、可以重试。
   */
  async toImport(
    id: number,
    raw: unknown,
    actor: Actor,
    imports: InboxImportUpload,
  ) {
    requirePermission(actor, 'business:edit');
    const v = inboxConvertSchema.parse(raw),
      row = this.row(id),
      item = this.get(id);
    if (item.status === 'converted' && item.convertedRef)
      return { workspaceId: item.convertedRef, item, reused: true };
    if (row.order_number !== null)
      throw new AppError(
        item.order?.deleted
          ? '这条收件建过的订单 ' + row.order_number + ' 已永久删除，要转入 AI 导入请先恢复待处理。'
          : '这条收件建了订单 ' + row.order_number + '，不用再转入 AI 导入。',
        409,
      );
    if (item.version !== v.expectedVersion)
      throw new ConflictError();
    if (!item.fileName) throw new InputError('这条内容没有文件，不能转入 AI 导入。');
    const file = this.file(id);
    const uploaded = await imports.upload(Buffer.from(file.content), file.name, false, v.kind);
    let workspace = uploaded.workspace;
    if (workspace.mode !== v.kind)
      workspace = imports.setMode(workspace.id, {
        expectedRevision: workspace.revision,
        mode: v.kind,
      });
    if (!workspace.id || workspace.mode !== v.kind)
      throw new AppError(
        '转入的识别任务类型不对，收件仍是待处理，可以重试或到 AI 导入页面处理。',
        409,
      );
    const next = this.changeStatus(
      id,
      {
        status: 'converted',
        convertedKind: v.kind,
        convertedRef: workspace.id,
        expectedVersion: v.expectedVersion,
      },
      actor,
      'to-import',
    );
    return { workspaceId: workspace.id, item: next, reused: false };
  }
  /**
   * 从收件新建订单：订单和“已处理”在一个保存点里一起办成，订单或收件哪一步没成就都不留。
   * 写库都是同步的，两个窗口同时建只有先到的那张，后到的回 409 说已经建过哪张；
   * 同一窗口重试（同账号、同请求号、同内容）回第一次建的那张。
   */
  createOrder(id: number, raw: unknown, actor: Actor, orders: InboxOrderTarget) {
    requirePermission(actor, 'business:edit');
    const v = inboxOrderSchema.parse(raw);
    const request = operationRequest('inbox-order', v.requestId, actor, { id, ...v });
    const order = onceByRequest(this.store, request, () => this.linkNewOrder(id, v, actor, orders), newOrderSchema);
    return { item: this.get(id), order };
  }
  private linkNewOrder(id: number, v: z.output<typeof inboxOrderSchema>, actor: Actor, orders: InboxOrderTarget) {
    const before = this.row(id);
    if (before.order_number !== null)
      throw new AppError('这条收件已经建过订单 ' + before.order_number + '，这次没有再建。', 409);
    if (before.status !== 'pending') throw new AppError(notPendingReason(before), 409);
    if (before.version !== v.expectedVersion) throw new ConflictError();
    const made = orders.create({ ...v.order, requestId: v.requestId }, actor);
    const order = { id: made.id, number: made.number, version: made.version };
    const db = this.store.db;
    const result = db
      .prepare(
        `UPDATE inbox_items SET status='converted',converted_kind='order',converted_ref=NULL,order_id=?,order_number=?,handled_by=?,handled_at=?,version=version+1
         WHERE id=? AND version=? AND status='pending' AND order_id IS NULL`,
      )
      .run(order.id, order.number, actor.id, new Date().toISOString(), id, v.expectedVersion);
    if (!result.changes) throw new ConflictError();
    audit(this.store, actor, {
      action: 'to-order',
      entity: 'inbox_items',
      id,
      document: {
        channel: before.channel,
        kind: before.kind,
        before: { status: before.status, version: before.version },
        after: { status: 'converted', orderId: order.id, orderNumber: order.number, version: before.version + 1 },
      },
    });
    return order;
  }
  /** 手工改处理状态（页面、助手）：只收状态和版本，转成了什么一律清空 */
  setStatus(id: number, input: z.input<typeof inboxStatusSchema>, actor: Actor) {
    const v = inboxStatusSchema.parse(input);
    return this.changeStatus(id, { ...v, convertedKind: null, convertedRef: null }, actor, 'status');
  }
  /**
   * 建了订单的收件不能改状态；订单永久删除以后只能恢复待处理（连同订单关联一起清掉，审计里留原单号），好重新建。
   */
  private assertStatusChangeable(row: ItemRow, status: z.output<typeof inboxStatusSchema>['status']) {
    if (row.order_number === null) return;
    const order = this.get(row.id).order;
    if (order?.deleted && status === 'pending') return;
    throw new AppError(
      order?.deleted
        ? '这条收件建过的订单 ' + row.order_number + ' 已永久删除，只能恢复待处理。'
        : '这条收件建了订单 ' + row.order_number + '，不能改状态。',
      409,
    );
  }
  /**
   * 改处理状态并写审计。审计只记状态变化、转入的识别任务和清掉的订单关联，不记消息正文、发送人、文件内容，
   * 也不记机器人的凭据。
   */
  private changeStatus(id: number, v: StatusChange, actor: Actor, action: 'status' | 'to-import') {
    requirePermission(actor, 'business:edit');
    const row = this.row(id),
      before = this.get(id);
    // 已经是这个状态（双击、网络重试）：直接返回，不报版本冲突、不重复写审计
    if (
      before.status === v.status &&
      before.convertedKind === v.convertedKind &&
      before.convertedRef === v.convertedRef
    )
      return before;
    this.assertStatusChangeable(row, v.status);
    const db = this.store.db;
    return inSavepoint(db, () => {
      // 走到这里的收件要么没有订单，要么订单已永久删除、正在恢复待处理：订单关联一律清掉
      const result = db
        .prepare(
          'UPDATE inbox_items SET status=?,converted_kind=?,converted_ref=?,order_id=NULL,order_number=NULL,handled_by=?,handled_at=?,version=version+1 WHERE id=? AND version=?',
        )
        .run(
          v.status,
          v.convertedKind,
          v.convertedRef,
          actor.id,
          new Date().toISOString(),
          id,
          v.expectedVersion,
        );
      if (!result.changes) throw new ConflictError();
      const after = this.get(id);
      const order = row.order_id === null ? {} : { orderId: row.order_id, orderNumber: row.order_number };
      audit(this.store, actor, {
        action,
        entity: 'inbox_items',
        id,
        document: {
          channel: before.channel,
          kind: before.kind,
          before: { status: before.status, version: before.version, ...order },
          after: {
            status: after.status,
            convertedKind: after.convertedKind,
            convertedRef: after.convertedRef,
            version: after.version,
          },
        },
      });
      return after;
    });
  }
}
