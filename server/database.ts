// 数据库装配。加载各模块的规格，确定业务库的建表顺序；这里不打开数据库。
import '../modules/accounts/schema/index.js';
import '../modules/ai/schema/index.js';
// 设置页沿用识别提示词在前、助手在后的登记顺序。
import '../modules/import/schema/index.js';
import '../modules/assistant/schema/index.js';
import '../modules/documents/schema/index.js';
import '../modules/finance/schema/index.js';
import '../modules/flow/schema/index.js';
import '../modules/inbox/schema/index.js';
import '../modules/operations/schema/index.js';
import '../modules/sales/schema/index.js';
import { registries } from '../modules/core/server/index.js';

// 保留建表、索引、触发器在 SQLite 中出现的先后。
registries.schemaDefinitions.setOrder([
  'migration', 'sales', 'base', 'operations', 'flow-documents', 'flow-refs', 'flow', 'documents',
  'marks', 'import', 'inbox', 'financeLedger', 'financeDealings', 'financeCosts', 'assistant',
]);
