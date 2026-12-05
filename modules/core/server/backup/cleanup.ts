import { DAY_MS, HOUR_MS, MINUTE_MS, errorMessage } from '../../shared/index.js';
import type { Store } from '../storage/db.js';

/** 启动几分钟后跑第一次 */
const FIRST_RUN_MINUTES = 5;

/**
 * 每日清理里的一项：name 给日志看，run 返回清了多少，unit 是日志里写的单位（不写就是“条”，回收空间写“页”）。
 * 一口气做完的直接返回数字；要分段做、段间让出事件循环的（回收空间）返回 Promise。
 */
export type CleanupJob = { name: string; run: () => number | Promise<number>; unit?: string };
type Cleaned = Record<string, number>;

/**
 * 跑一轮清理。库正开着事务就整轮跳过（返回 null），等下一次再看：助手执行方案时会把保存点跨着 await 开着，
 * 清理语句不能混进别人的事务里（那边退回，清理也跟着退回；那边提交，清理就成了它的一部分）。
 * 不跳过时返回这一轮的 Promise。一口气做完的项同步做完，不让出事件循环；
 * 等过分段的项以后可能有人开了事务，这时剩下的项不做，留到下一轮。
 * 某一项失败只记日志，不影响别的项，也不影响业务。
 */
export function runCleanup(store: Store, jobs: CleanupJob[], log: (message: string) => void = console.error) {
  if (store.db.isTransaction) return null;
  return runJobs(store, jobs, log);
}

async function runJobs(store: Store, jobs: CleanupJob[], log: (message: string) => void) {
  const cleaned: Cleaned = {};
  for (const job of jobs) {
    if (store.db.isTransaction) break;
    try {
      const result = job.run();
      cleaned[job.name] = typeof result === 'number' ? result : await result;
    } catch (error) {
      log('每日清理失败（' + job.name + '）：' + errorMessage(error));
    }
  }
  return cleaned;
}

/**
 * 每日清理：启动五分钟后跑第一次，之后每小时看一次，距上次清理满 24 小时才再清；
 * 碰上库正开着事务的那次不算，下个小时再看。清什么由装配层传进来（各模块提供自己的清理函数）。
 * 一轮开始就记下时间，分段的项还没做完时下一次定时不会再开一轮；做完打一行日志。
 * 返回停止定时器的函数，关闭服务时调（做到一半的回收在库关掉后自己停下）。
 */
export function scheduleDailyCleanup(store: Store, jobs: CleanupJob[]) {
  let last = 0;
  const report = (cleaned: Cleaned) => {
    const done = jobs.filter((job) => (cleaned[job.name] ?? 0) > 0);
    if (done.length)
      console.log('每日清理：' + done.map((job) => job.name + ' ' + cleaned[job.name] + ' ' + (job.unit ?? '条')).join('，'));
  };
  const failed = (error: unknown) => console.error('每日清理失败：', errorMessage(error)); // 库已关闭等
  const run = () => {
    if (Date.now() - last < DAY_MS) return;
    try {
      const round = runCleanup(store, jobs);
      if (!round) return;
      last = Date.now();
      round.then(report, failed);
    } catch (error) {
      failed(error);
    }
  };
  const first = setTimeout(run, FIRST_RUN_MINUTES * MINUTE_MS),
    timer = setInterval(run, HOUR_MS);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
