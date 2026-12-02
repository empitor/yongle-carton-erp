import type { DeletionApi, LifecycleApi, RecordEntity } from '../shared/deletion-business.js';
import { call } from '../../core/web/index';
import type { LifecycleAction } from './lifecycle';

const lifecycle = call<LifecycleApi>();
const deletions = call<DeletionApi>();

/**
 * 档案（客户、产品、订单、供应商、采购单、库存品）批量归档、恢复：POST /api/<档案>/batch，每条单独办，逐条回成没成。
 * 单据的批量归档恢复走 flow/flow-api.ts 的 archiveFlows；两边办完怎么说是同一套（lifecycle.ts 的 lifecycleOutcome）。
 */
export const requestLifecycle = (
  entity: RecordEntity,
  action: LifecycleAction,
  rows: { id: number; version: number }[],
) =>
  lifecycle(`POST /${entity}/batch`, {
    body: { action, acknowledged: true, items: rows.map((r) => ({ id: r.id, version: r.version })) },
  }).then((r) => r.results);

type DeletionPreviewBody = DeletionApi['POST /deletions/preview']['body'];
/** 能删的记录种类（和数据管理同一套模块名） */
export type DeletionModule = DeletionPreviewBody['module'];

/** 删除前查会一起处理的记录：哪类记录、哪几条（带版本号）、库存怎么处理 */
export const previewDeletion = (selection: DeletionPreviewBody) => deletions('POST /deletions/preview', { body: selection });

/** 按查到的清单（deletionDigest）删除；不在本机删已确认的单据要带本人密码 */
export const executeDeletion = (body: DeletionApi['POST /deletions/execute']['body']) =>
  deletions('POST /deletions/execute', { body });
