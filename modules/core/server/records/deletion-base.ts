// 基础模块自己的表在删除、初始化时怎么处理（登记接口见 deletion-rules.ts）。由 core/index.ts 引入，加载基础模块时就登记。
import { count } from '../storage/sqlite/sql.js';
import { registerReset } from './deletion-rules.js';

registerReset({
  module: '基础', priority: 49,
  tables: {
    record_lifecycle: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM record_lifecycle'),
      clear: (db) => db.exec('DELETE FROM record_lifecycle'),
    },
  },
});
// 按天的流水号计数（number_sequences）不清，单号不回头。
registerReset({
  module: '基础', priority: 51,
  tables: {
    operation_requests: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM operation_requests'),
      clear: (db) => db.exec('DELETE FROM operation_requests'),
    },
  },
});
