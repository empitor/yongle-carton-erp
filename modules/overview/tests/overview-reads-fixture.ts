// 业务总览的几样读法给别的模块的测试直接调（经营概况的汇总、一段时间的订单、按时间段的修改记录、查删改影响）：
// 产品代码里只有业务总览自己用（经营概况页、助手的 overview.get 和 history.records，查删改影响经插座给助手），不进出口。
export { buildDashboard } from '../server/dashboard.js';
export { periodOrders } from '../server/period-records.js';
export { auditTrail, recordContext } from '../server/record-context.js';
