import { z } from 'zod';
import { AUDIT_SOURCE } from '../../core/shared/index.js';
import { recordKinds } from '../../flow/shared/index.js';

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
});

/**
 * 页面发来的数据管理命令：多认一项 entry（数据管理窗口带“数据管理”这个来源），这次办的事审计都记成数据管理。
 * 生产页、仓库页、到货识别借这个接口做的不带，记成页面；助手的命令不认这一项。
 */
const pageCommand = command.extend({
  entry: z.literal(AUDIT_SOURCE.dataManagement).optional(),
});
export const managementSchemas = {
  command,
  pageCommand,
  recordsQuery: z.object({ module: command.shape.module }),
};
