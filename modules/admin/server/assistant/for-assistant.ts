// 只管：数据管理交给助手的东西拼成一份（server/index.ts 标注成插座 adminForAssistant）：13 条工具（records.* 7 条、
// management.* 6 条）、记录模块对照（含页面报的记录种类怎么换）、记录链接、删除方案换库存处理、从收件新建订单。
import { flowForAdmin } from '../../../flow/server/index.js';
import { recordModules } from '../../shared/record-modules.js';
import { isRecordModule, modulePages, recordKindOf, stockKindOf } from './record-modules.js';
import { managementTools, workspaceDeletes } from './management.js';
import { moduleOfPage, recordLink } from './record-rows.js';
import { recordLifecycleTools, withInventoryPolicy } from './records-lifecycle.js';
import { recordReadTools } from './records-read.js';
import { createOrder, newOrderInput, recordSaveTools } from './records-save.js';

export const forAssistant = {
  tools: [...recordReadTools, ...recordSaveTools, ...recordLifecycleTools, ...managementTools],
  recordModules: { names: recordModules, isModule: isRecordModule, recordKindOf, stockKindOf, pageKinds: flowForAdmin.recordKinds, moduleOfPage, pages: modulePages },
  recordLink,
  withInventoryPolicy,
  workspaceDeletes,
  newOrder: {
    input: newOrderInput,
    create: createOrder,
  },
};
