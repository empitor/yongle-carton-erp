import { registries } from '../../core/server/index.js';

// 使用手册（GET /api/guide）：出错记录里叫“查看使用说明”，地址记 /api/guide
registries.operationLabels.register('系统资料', { resources: [['/guide', '使用说明']] });
