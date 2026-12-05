// 收件箱的表在初始化时怎么处理（登记接口见 modules/core/server/records/deletion-rules.ts）。由本模块的 index.ts 引入。
import { count, registerReset, registries } from '../../core/server/index.js';

// 收件和按 SHA-256 存的附件一起清（两张表之间没有外键）
registerReset({
  module: '收件箱', priority: 20,
  tables: {
    inbox_items: {
      systemStatusRank: 70,
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM inbox_items'),
      clear: (db) => db.exec('DELETE FROM inbox_items'),
    },
    inbox_files: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM inbox_files'),
      clear: (db) => db.exec('DELETE FROM inbox_files'),
    },
  },
});

registries.operationLabels.register('收件箱', {
  actions: [
    ['POST', /^\/inbox\/[^/]+\/convert$/, '收件箱转成识别'],
    ['POST', /^\/inbox\/[^/]+\/order$/, '收件箱新建订单'],
    ['POST', /^\/inbox\/upload$/, '上传到收件箱'],
  ],
  resources: [['/inbox', '收件箱']],
});
