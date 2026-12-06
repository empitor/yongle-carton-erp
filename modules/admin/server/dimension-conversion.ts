// 数据管理命令（页面和助手的 management.execute 同一条，DataManagementService 的 execute）改产品、库存品的尺寸单位时：
// 按原单位把每条记录的长宽高换算好，放进 patches 按记录给（补丁里写了的那一边照写，不换算）；原单位不知道就拒绝，不猜。
// 只有助手发来的命令收 dimensionPolicy（assistantCommand）：写 relabel 的只改单位标签，没写的按原单位换算。
// 页面发来的命令不收这一项（带了回 400），只改标签（编辑窗交的是整份内容）。
// 哪些模块有尺寸、单位怎么认、怎么换算由各业务模块的记录适配给（unitConversion）。
import { z } from 'zod';
import { isRecord } from '../../core/shared/index.js';
import { AppError } from '../../core/server/index.js';
import { managementSchemas } from '../shared/index.js';
import type { Origin } from './managed-save.js';
import { isManagedModule, managedAdapters } from './record-adapters.js';

/** 助手发来的数据管理命令：比共用的命令多认一项 dimensionPolicy（convert 按原单位换算长宽高，relabel 只改单位标签） */
export const assistantCommand = managementSchemas.command.extend({
  dimensionPolicy: z.enum(['convert', 'relabel']).optional(),
});

type Command = {
  module: string;
  action: string;
  items: readonly { id: number }[];
  patch: Record<string, unknown>;
  patches?: Record<string, Record<string, unknown>>;
  dimensionPolicy?: 'convert' | 'relabel';
};

/** 按字段名读记录上的一项（各模块字段不同，没有的是 undefined） */
const field = (record: unknown, key: string) => (isRecord(record) ? record[key] : undefined);
/** 记录上一边的尺寸：数字或没填（null）；别的样子说明记录读错了 */
function dimension(record: unknown, axis: string) {
  const value = field(record, axis);
  if (value === null || typeof value === 'number') return value;
  throw new Error('记录的尺寸不是数字：' + axis);
}

/** 有尺寸的模块（产品、库存品）怎么认单位、怎么换算；别的模块没有 */
const dimensionsOf = (module: string) => (isManagedModule(module) ? managedAdapters[module].unitConversion : undefined);

/** 这条命令要不要换算尺寸：助手发来的改产品、库存品的尺寸单位，没说只改标签 */
export function convertsDimensions(command: Command, origin: Origin) {
  return (
    origin === 'management-assistant' &&
    command.action === 'update' &&
    !!command.patch.dimensionUnit &&
    !!dimensionsOf(command.module) &&
    command.dimensionPolicy !== 'relabel'
  );
}

/** 换算好的 patches：records 是选中的这几条改之前的样子（按编号找，record 是读出来的那条） */
export function convertedPatches(command: Command, records: ReadonlyMap<number, { record: unknown }>) {
  const dimensions = dimensionsOf(command.module);
  if (!dimensions) throw new Error('没有尺寸的模块不换算：' + command.module);
  const to = dimensions.unit(command.patch.dimensionUnit);
  const patches: Record<string, Record<string, unknown>> = { ...command.patches };
  for (const item of command.items) {
    const before = records.get(item.id)?.record;
    const from = dimensions.unit(field(before, 'dimensionUnit'));
    if (!before || !from || !to)
      throw new AppError('原尺寸单位未知，不能猜测换算；请明确仅更正标签或实际尺寸。', 409);
    const each: Record<string, unknown> = { ...patches[String(item.id)] };
    for (const axis of ['length', 'width', 'height'])
      if (!Object.hasOwn(command.patch, axis)) each[axis] = dimensions.convert(dimension(before, axis), from, to);
    patches[String(item.id)] = each;
  }
  return patches;
}
