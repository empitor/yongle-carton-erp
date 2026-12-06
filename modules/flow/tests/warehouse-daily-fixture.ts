// 别的模块的测试要整份读仓库台账（按天、全部列的 get，组装好的 records）时用这里：
// 单据流转出口不给 WarehouseDaily，业务代码经插座 flowServerForOverview.daily 读。
export { WarehouseDaily } from '../server/daily.js';
