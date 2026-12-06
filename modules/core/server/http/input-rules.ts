// 只有服务端用的录入口径，经出口的 inputRules 一个名字给各模块（前端不用，不放共用层出口）。
// 定义留在共用层文件里，和两端都用的同一套规则放在一起：
// - 查重比名字的两档键 duplicateKey、looseKey（三档口径见 modules/core/shared/name-keys.ts，两端都用的 nameKey 在共用层出口）；
// - 单位不对时的提示 finishedUnitMessage、rawUnitMessage（单位规则见 modules/core/shared/units.ts）。
export { duplicateKey, looseKey } from '../../shared/name-keys.js';
export { finishedUnitMessage, rawUnitMessage } from '../../shared/units.js';
