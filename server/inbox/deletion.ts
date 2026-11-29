// 收件箱的表在初始化时怎么处理（登记接口见 server/core/records/deletion-rules.ts）。由本模块的 index.ts 引入。
import { registerReset } from '../core/index.js';

// 收件和按 SHA-256 存的附件一起清（两张表之间没有外键）
registerReset({ module: '收件箱', order: 20, statements: ['DELETE FROM inbox_items', 'DELETE FROM inbox_files'] });
