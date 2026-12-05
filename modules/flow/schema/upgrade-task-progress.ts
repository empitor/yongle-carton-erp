import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { many, registries } from '../../core/server/index.js';

/**
 * 第 33 步：加生产任务的完工进度缓存表 flow_task_progress（单据列表“待处理”、页头统计、助手今日概览按它圈没做完的任务），
 * 按当时的单据回填：每张生产任务一行，计划数取任务内容的 quantity，已入库合格数取内容 taskId 挂着它、已入库的完工单的
 * goodQuantity 之和，都换成千分整数（和任务视图的完工进度同一个口径）。
 * 建表照当时的样子写成字面量，以后改 tables.ts 的建表这里不跟着改；千分换算照当时 modules/core/shared/quantity.ts 的
 * quantityUnits 抄一份写死，已发布的步骤不随它变。数量写法不对的（程序写不出来）整步失败，升级回滚。
 */
const VERSION = 33;
const v33Sql = `
CREATE TABLE flow_task_progress(
  task_id INTEGER PRIMARY KEY,
  planned_units INTEGER NOT NULL CHECK(planned_units>=0),
  completed_units INTEGER NOT NULL CHECK(completed_units>=0)
) STRICT;
CREATE INDEX flow_task_progress_open ON flow_task_progress(task_id) WHERE completed_units<planned_units;
`;

/** 当时的千分换算：一只是多少个千分之一、最多几位小数 */
const V33_UNITS_PER_QUANTITY = 1000,
  V33_DECIMALS = 3;
/** 数量文字换千分整数（当时的写法：非负，整数部分最多 9 位，最多 3 位小数） */
function v33Units(value: string) {
  const text = value.trim();
  if (!/^(0|[1-9]\d{0,8})(\.\d{1,3})?$/.test(text)) throw new Error('生产任务或完工单的数量写法不对，没法回填完工进度：' + value);
  const [whole, fraction = ''] = text.split('.');
  return Number(whole) * V33_UNITS_PER_QUANTITY + Number(fraction.padEnd(V33_DECIMALS, '0'));
}

/** 回填读的两种行，照当时的单据结构写死：完工单挂的任务（可以不挂）和合格数，生产任务的计划数 */
const v33Done = z.object({ task_id: z.number().int().nullable(), good: z.string() });
const v33Task = z.object({ id: z.number().int(), quantity: z.string() });

function backfill(db: DatabaseSync) {
  const completed = new Map<number, number>();
  const done = many(db, v33Done,
    "SELECT json_extract(document,'$.taskId') AS task_id,json_extract(document,'$.goodQuantity') AS good FROM flow_documents WHERE kind='production' AND status='confirmed'");
  for (const r of done) if (r.task_id !== null) completed.set(r.task_id, (completed.get(r.task_id) ?? 0) + v33Units(r.good));
  const insert = db.prepare('INSERT INTO flow_task_progress(task_id,planned_units,completed_units) VALUES(?,?,?)');
  for (const t of many(db, v33Task, "SELECT id,json_extract(document,'$.quantity') AS quantity FROM flow_documents WHERE kind='task' ORDER BY id"))
    insert.run(t.id, v33Units(t.quantity), completed.get(t.id) ?? 0);
}

registries.schemaDefinitions.register('单据流转', {
  steps: [
    {
      version: VERSION,
      name: '加生产任务的完工进度缓存表，按已入库的完工单回填',
      up(db) {
        db.exec(v33Sql);
        backfill(db);
      },
    },
  ],
});
