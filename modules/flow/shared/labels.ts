import { flowNames } from './flow-display.js';
import { flowKinds } from './flow-kinds.js';
import { operationsRecordNames } from '../../operations/shared/deletion-display.js';
import { recordEntities } from '../../operations/shared/index.js';
import { salesRecordNames } from '../../sales/shared/deletion-display.js';

/**
 * 界面上的名字全站一个说法：档案和单据叫什么、几个区块叫什么（栏目叫法在 modules/sales/shared/field-names.ts）。
 * 改叫法只改这里。
 */
export const recordNames: Record<string, string> = {
  ...salesRecordNames,
  ...operationsRecordNames,
  ...flowNames,
};

/** 修改历史、记录管理和删除共用的业务记录种类，档案在前、单据在后。 */
export const recordKinds = [...recordEntities, ...flowKinds] as const;
