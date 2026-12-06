// 只管：数据管理交给助手的东西拼成一份（server/index.ts 标注成插座 adminForAssistant）：13 条工具（records.* 7 条、
// management.* 6 条）、记录模块对照、按编号读一条、记录链接、删除方案换库存处理、从收件新建订单。
import { isRecordModule, moduleOfRecord, recordKindOf, recordModules, stockKindOf } from '../../shared/record-modules.js';
import { managementTools } from './management.js';
import { recordLink, recordRow } from './record-rows.js';
import { recordLifecycleTools, withInventoryPolicy } from './records-lifecycle.js';
import { recordReadTools } from './records-read.js';
import { newOrderInput, recordSaveTools, reviewedSave } from './records-save.js';

export const forAssistant = {
  tools: [...recordReadTools, ...recordSaveTools, ...recordLifecycleTools, ...managementTools],
  recordModules: { names: recordModules, isModule: isRecordModule, recordKindOf, stockKindOf, moduleOfRecord },
  recordRow,
  recordLink,
  withInventoryPolicy,
  newOrder: {
    input: newOrderInput,
    create: (store: Parameters<typeof reviewedSave>[0], order: Record<string, unknown>, actor: Parameters<typeof reviewedSave>[2]) =>
      reviewedSave(store, { entity: 'orders', action: 'create', input: order }, actor),
  },
};
