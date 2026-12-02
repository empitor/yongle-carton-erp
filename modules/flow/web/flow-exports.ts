// 给别的模块用的单据读写、核对和叫法，合成一个对象经 index.ts 对外：AI 导入的到货单、数据管理和业务总览用
import { confirmPreview, createFlow, previewFlow, readFlow, updateFlow } from './flow-api';
import { confirmedMessage, correctLabel, infoSavedMessage, isCorrectable } from './flow-words';
import { flowStatusTone } from './status-tone';

export const flowApi = {
  confirmPreview,
  createFlow,
  previewFlow,
  readFlow,
  updateFlow,
  confirmedMessage,
  correctLabel,
  infoSavedMessage,
  isCorrectable,
  statusTone: flowStatusTone,
};
