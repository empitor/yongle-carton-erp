import { rows } from '../schema/rows.js';
import { salesForImport } from '../../sales/server/index.js';
import { z } from 'zod';
import { many, one, parseStoredJson, type Store } from '../../core/server/index.js';
import type { ImportWorkspaceView } from '../shared/index.js';
import { storedReceipt } from './import-receipt.js';

/**
 * 正式导入的记录（import_executions）：哪份工作区、哪份原件导入过哪张订单，那张订单现在还在不在、归没归档。
 * 只读；写在 import-execution.ts 的执行里。
 */
type ImportedRef = NonNullable<ImportWorkspaceView['imported']>;

const executionRow = rows.import_executions.pick({ id: true, source_id: true, order_id: true, document: true });
const EXECUTION_COLUMNS = 'id,source_id,order_id,document';
/** 列表里只用到回执的订单编号和单号 */
const receiptOrder = storedReceipt.pick({ orderId: true, orderNumber: true });

/** 一批导入记录连同那张订单现在的单号、归没归档、删没删（订单按这一批一次查） */
function refsFromRows(store: Store, found: readonly z.infer<typeof executionRow>[]): ImportedRef[] {
  const ids = found.flatMap((r) => (r.order_id === null ? [] : [r.order_id]));
  const numbers = salesForImport.orderNumbers(store, ids),
    archived = store.archivedAmong('orders', ids);
  return found.map((row) => {
    const receipt = parseStoredJson(receiptOrder, row.document, `import_executions.document（${row.id}）`);
    const base = {
      executionId: row.id,
      orderId: receipt.orderId,
      orderNumber: receipt.orderNumber,
      sourceId: row.source_id,
    };
    const number = row.order_id === null ? undefined : numbers.get(row.order_id);
    return row.order_id !== null && number !== undefined
      ? { ...base, orderId: row.order_id, orderNumber: number, archived: archived.has(row.order_id) }
      : { ...base, archived: true, permanentlyDeleted: true };
  });
}

/** 这份工作区自己的导入记录（source_id 唯一）。用于不重复导入、导入后只读。 */
export function findOwnImport(store: Store, sourceId: string) {
  const row = one(store.db, executionRow, `SELECT ${EXECUTION_COLUMNS} FROM import_executions WHERE source_id=?`, sourceId);
  return row ? refsFromRows(store, [row])[0] : undefined;
}

/** 同一原件的全部导入记录，按时间倒序。用于区分有效订单、已归档和已永久删除。 */
export function findFileImports(store: Store, fileHash: string) {
  const found = many(
    store.db,
    executionRow,
    `SELECT ${EXECUTION_COLUMNS} FROM import_executions WHERE file_hash=? ORDER BY rowid DESC`,
    fileHash,
  );
  return refsFromRows(store, found);
}

/**
 * 这份工作区导入过就返回它的记录（historical=false）；没导入过但同一原件以前导入过，
 * 返回最近那次（historical=true），只用于提示“此前处理过”，不阻断识别。
 */
export function findImport(store: Store, id: string, fileHash?: string): ImportWorkspaceView['imported'] {
  const own = findOwnImport(store, id);
  if (own) return own;
  if (!fileHash) return undefined;
  const row = one(
    store.db,
    executionRow,
    `SELECT ${EXECUTION_COLUMNS} FROM import_executions WHERE file_hash=? ORDER BY rowid DESC LIMIT 1`,
    fileHash,
  );
  return row ? { ...refsFromRows(store, [row])[0], historical: true } : undefined;
}

/** 这个内容指纹以前导入过、而且那张订单还在 */
export function fingerprintImported(store: Store, fingerprint: string) {
  return many(
    store.db,
    z.object({ order_id: z.number() }),
    'SELECT order_id FROM import_executions WHERE fingerprint=? AND order_id IS NOT NULL',
    fingerprint,
  ).some((row) => salesForImport.records(store).order(row.order_id, true) !== undefined);
}

/** 这几份工作区各自的导入记录，按工作区编号；没导入过的不在里面（收件箱显示转订单的收件建出的订单） */
export function findOwnImports(store: Store, sourceIds: readonly string[]) {
  const found = many(
    store.db,
    executionRow,
    `SELECT ${EXECUTION_COLUMNS} FROM import_executions WHERE source_id IN (SELECT value FROM json_each(?))`,
    JSON.stringify(sourceIds),
  );
  const refs = refsFromRows(store, found);
  return new Map(found.map((row, i) => [row.source_id, refs[i]]));
}

/** 导入出这张订单的工作区编号（订单详情找来源收件） */
export function importSourcesOf(store: Store, orderId: number) {
  const source = rows.import_executions.pick({ source_id: true });
  return many(store.db, source, 'SELECT source_id FROM import_executions WHERE order_id=?', orderId).map((r) => r.source_id);
}
