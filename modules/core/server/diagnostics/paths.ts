import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerVersionedSqlite } from '../backup/versioned-sqlite-spec.js';
import { problemLogDatabase } from './schema/problems.js';
import { defaultDbPath } from '../storage/db.js';

/**
 * 出错记录库的默认位置（装配时用）：跟着业务库目录放在 logs/ 下（运行日志在同一目录，见 modules/system/server/paths.ts）。
 * 测试一律传 ':memory:' 或临时目录，不用这里的默认位置。
 */
export const defaultProblemLogPath = () => join(dirname(defaultDbPath), 'logs', 'problems.sqlite');
registerVersionedSqlite('基础', problemLogDatabase, defaultProblemLogPath);

/** 程序目录，调用栈按它显示相对路径。 */
export const programRoot = fileURLToPath(new URL('../../../../', import.meta.url));
