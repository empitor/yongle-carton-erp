// 系统资料模块主人夹具：别的模块的测试要一份自己写得进去的运行日志（RunLog）时经这里，它不在出口
// （装配经插座 systemForApp.runLog.capture 拿只读的运行日志）。
// 先加载出口：和原来经出口引时一样
import '../server/index.js';

export { RunLog } from '../server/run-log.js';
