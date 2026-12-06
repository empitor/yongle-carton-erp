// 对外接口：别的模块只能从这里引用这个模块。
// 系统资料：给助手和管理员排查、查阅用的运行日志、程序代码、使用手册（“使用说明”页和助手的 guide.read）。
import './operation-labels.js';
import { diagnosticsTools } from './assistant-diagnostics.js';
import { guideTools } from './assistant-guide.js';
import { sourceTools } from './assistant-source.js';
import { defaultRunLogPath, programSource } from './paths.js';
import { RunLog, captureProcessOutput } from './run-log.js';
import type { SystemForApp } from './sockets/system-for-app.js';
import type { SystemForAssistant } from './sockets/system-for-assistant.js';
import { userManualRouter } from './user-manual.js';

export { programSource } from './paths.js';
export { RunLog, captureProcessOutput } from './run-log.js';
/** 给助手用的（插座 sockets/system-for-assistant.ts）：使用说明、读程序代码、最近出错、运行日志五条只读工具 */
export const systemForAssistant: SystemForAssistant = { tools: [...guideTools, ...diagnosticsTools, ...sourceTools] };
/** 交给装配的（插座 sockets/system-for-app.ts）：使用手册的地址、运行日志、读程序代码的范围 */
export const systemForApp: SystemForApp = {
  manualRouter: userManualRouter,
  runLog: {
    defaultPath: defaultRunLogPath,
    capture: (file) => {
      const log = new RunLog(file);
      return { lines: () => log.lines(), stop: captureProcessOutput(log) };
    },
  },
  programSource,
};
