import { z } from 'zod';
import { AUDIT_SOURCE, MAX_PAGE_SIZE, pagingSchema } from '../../core/shared/index.js';
import { recordKinds } from '../../flow/shared/index.js';
import { salesSearch } from '../../sales/shared/index.js';

/** 数据管理不处理物理删除，界面和助手均走删除引擎。 */
const command = z.strictObject({
  requestId: z.uuid(),
  module: z.enum(recordKinds),
  action: z.enum(['create', 'update', 'archive', 'restore', 'confirm', 'cancel', 'reverse']),
  items: z
    .array(z.strictObject({ id: z.number().int().positive(), version: z.number().int().positive() }))
    .max(100)
    .default([]),
  patch: z.record(z.string(), z.unknown()).default({}),
  patches: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  confirmDistinct: z.boolean().optional(),
  reason: z.string().trim().min(1).max(1000),
  /** 改产品、库存品的尺寸单位：convert 按原单位换算长宽高，relabel 只改单位标签；不写时页面发来的只改标签、助手发来的换算 */
  dimensionPolicy: z.enum(['convert', 'relabel']).optional(),
});

/**
 * 页面发来的数据管理命令：多认一项 entry（数据管理窗口带“数据管理”这个来源），这次办的事审计都记成数据管理。
 * 生产页、仓库页、到货识别借这个接口做的不带，记成页面；助手的命令不认这一项。
 */
const pageCommand = command.extend({
  entry: z.literal(AUDIT_SOURCE.dataManagement).optional(),
});
/** 搜索框里的字：按名称、单号、客户名、供应商名或内部编号搜，前后空格不算 */
const searchText = z.string().trim().max(salesSearch.SEARCH_MAX_LENGTH).optional();
/** 地址上的一串编号“1,2,3”：关联候选按编号补读当前选着的那几条，一次最多 MAX_PAGE_SIZE 条 */
const idList = z
  .string()
  .regex(/^\d+(,\d+)*$/)
  .transform((text) => [...new Set(text.split(',').map(Number))])
  .pipe(z.array(z.number().int().positive()).max(MAX_PAGE_SIZE));
/**
 * 数据管理列表：按关键字搜、按编号从新到旧分页（分页参数同全站列表 pagingSchema，不带 page 时回全部筛出来的，
 * 助手读一个模块的全部记录靠这个）。关联候选：按关键字搜最新的一页，或按编号补读当前选着的几条。
 */
export const managementSchemas = {
  command,
  pageCommand,
  recordsQuery: pagingSchema.pick({ page: true, pageSize: true }).extend({ module: command.shape.module, q: searchText }),
  refsQuery: z.object({ module: command.shape.module, q: searchText, ids: idList.optional() }),
};
