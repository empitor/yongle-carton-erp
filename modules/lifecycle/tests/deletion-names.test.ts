// 删除叫法（各表主人的 shared/deletion-display.ts，装配在 shared/business-management/assembly.ts）里写的表名、
// 解除的字段名、单据种类要是建表里有的：名字从各模块 schema/rows.ts（按建表生成）推出来，写错编译不过。
// 共用层看不到建表（模块分层），所以核对放在这里。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { z } from 'zod';
import { rows } from '../../../tests/support/table-rows.js';
import { flowDeletion, type FlowDocument } from '../../flow/shared/index.js';
import { importDeletionTables } from '../../import/shared/index.js';
import { operationsDeletion } from '../../operations/shared/index.js';
import { salesDeletion } from '../../sales/shared/index.js';
import type { DeletionDisplay } from '../shared/deletion-words.js';

type Rows = typeof rows;
type Table = keyof Rows & string;
type Column = { [T in Table]: keyof z.output<Rows[T]> & string }[Table];
/** 列名，加删除引擎整项去掉的单据内容字段（流水 movements，modules/flow/server/deletion.ts 解除） */
type Field = Column | Extract<keyof FlowDocument, 'movements'>;

/** 键只能是 Allowed 里的：多出来的键要求是 never，写错名字编译不过 */
type Only<T, Allowed> = { readonly [K in keyof T]: K extends Allowed ? T[K] : never };
type TableRules<T> = Only<
  { [K in keyof T]: T[K] extends { fieldNotes: infer F } ? T[K] & { fieldNotes: Only<F, Field> } : T[K] },
  Table
>;
type Parts = Pick<DeletionDisplay, 'tables' | 'fieldNotes' | 'documentTable'>;
/** 值里的表名、种类按 DeletionDisplay 的名字类型核对，键按 Only 核对 */
type Checked<D extends Parts> = Pick<DeletionDisplay<{ table: Table; field: Field }>, keyof Parts>
  & { tables: TableRules<D['tables']>; fieldNotes: Only<D['fieldNotes'], Field> };

// 和装配同一份
const tables = { ...salesDeletion.tables, ...operationsDeletion.tables, ...flowDeletion.tables, ...importDeletionTables };
const fieldNotes = { ...salesDeletion.fieldNotes, ...operationsDeletion.fieldNotes, ...flowDeletion.fieldNotes };
const display = { tables, fieldNotes, documentTable: flowDeletion.table };
const checked: Checked<typeof display> = display;

test('删除叫法里的表都是建表里有的', () => {
  const named = [...Object.keys(checked.tables), checked.documentTable];
  assert.deepEqual(named.filter((table) => !Object.hasOwn(rows, table)), []);
});

// 名字写错必须编译不过：由类型检查守，哪天能编译了 tsc 报“没用上的 @ts-expect-error”。
const typeOnly = (_check: () => unknown) => undefined;
typeOnly(() => {
  const wrong = { ...display, fieldNotes: { ...fieldNotes, replaced_byX: '不再关联替代它的单据' } };
  // @ts-expect-error 列名写错
  const c: Checked<typeof wrong> = wrong;
  return c;
});
typeOnly(() => {
  const wrong = { ...display, tables: { ...tables, flow_documentsX: { label: '业务单据' } } };
  // @ts-expect-error 表名写错
  const c: Checked<typeof wrong> = wrong;
  return c;
});
typeOnly(() => {
  const wrong = { ...display, tables: { ...tables, purchases: { label: '采购单', fieldNotes: { customer_order_idX: '不再记给' } } } };
  // @ts-expect-error 表自己的解除说法里列名写错
  const c: Checked<typeof wrong> = wrong;
  return c;
});
typeOnly(() => {
  const note = { before: '不再挂', table: 'flow_documentsX', kind: 'task' } as const;
  const wrong = { ...display, fieldNotes: { ...fieldNotes, task_id: note } };
  // @ts-expect-error 说法里引用的表名写错
  const c: Checked<typeof wrong> = wrong;
  return c;
});
typeOnly(() => {
  const note = { before: '不再挂', table: 'flow_documents', kind: 'taskX' } as const;
  const wrong = { ...display, fieldNotes: { ...fieldNotes, task_id: note } };
  // @ts-expect-error 单据种类写错
  const c: Checked<typeof wrong> = wrong;
  return c;
});
