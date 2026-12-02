// 测试核对持久化结果时，从各表主人借用生成的行结构。
import { rows as core } from '../../modules/core/schema/rows.js';
import { rows as accounts } from '../../modules/accounts/schema/rows.js';
import { rows as ai } from '../../modules/ai/schema/rows.js';
import { rows as assistant } from '../../modules/assistant/schema/rows.js';
import { rows as documents } from '../../modules/documents/schema/rows.js';
import { rows as finance } from '../../modules/finance/schema/rows.js';
import { rows as flow } from '../../modules/flow/schema/rows.js';
import { rows as importRows } from '../../modules/import/schema/rows.js';
import { rows as inbox } from '../../modules/inbox/schema/rows.js';
import { rows as operations } from '../../modules/operations/schema/rows.js';
import { rows as sales } from '../../modules/sales/schema/rows.js';

export const rows = {
  ...core, ...accounts, ...ai, ...assistant, ...documents, ...finance, ...flow, ...importRows, ...inbox, ...operations, ...sales,
};
