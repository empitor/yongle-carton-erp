import { fieldTitle } from '../../core/shared/index.js';
import { recordKinds, recordNames } from '../../flow/shared/index.js';
import '../../sales/shared/index.js';

export const dataManagementNames: Record<string, string> = { ...recordNames, workspaces: 'AI识别工作区' };

/** 完工单只经生产页的“登记完工”入口产生。 */
export const dataManagementNoCreate: Partial<Record<(typeof recordKinds)[number], string>> = {
  production: '登记完工请到生产页用“登记完工”。',
};

/** 编辑窗字段先按记录种类、上一层取带单位的标题，没登记的保留原字段代码。 */
export function dataManagementFieldName(key: string, parent = '', module = '') {
  return fieldTitle(key, { record: module, parent }) || key;
}
