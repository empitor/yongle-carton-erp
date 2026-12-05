import type { Store } from '../../core/server/index.js';
import type { Actor } from '../../core/server/index.js';
import { AppError, audit, registries } from '../../core/server/index.js';
import { errorMessage } from '../../core/shared/index.js';
import type { ImportManager } from '../../import/server/index.js';
import type { BusinessResetScope } from '../shared/index.js';
// 初始化删文件（识别工作区、原件归档）：不在事务里就当场删；还在外层事务里就等外层提交了再删，外层回滚就留着。

/** 外层事务还没结束时，隔多久再看一次 */
const RETRY_MS = 200;
/** 最多看几次（共 5 分钟）：外层事务一直不结束就放弃，文件留着，下次初始化时会清掉 */
const MAX_TRIES = 1500;

/** 初始化搬到一旁的 AI 工作区（识别导入的 stageAllWorkspaces）：搬好的、搬不动的；真删、搬回去 */
type StagedWorkspaces = ReturnType<ImportManager['stageAllWorkspaces']>;
/** 初始化清完业务表以后要删的文件：哪个库、谁办的、范围、初始化编号、搬到一旁的工作区、删原件归档的办法 */
export type ResetFiles = {
  store: Store;
  actor: Actor;
  scope: BusinessResetScope;
  resetId: string;
  staged: StagedWorkspaces | null;
  archive?: () => number;
};

/** 把全部 AI 工作区搬到一旁；有搬不动的就全部搬回去，什么都不清就停下 */
export function stageWorkspaces(stage: () => StagedWorkspaces) {
  const staged = stage();
  if (!staged.failed.length) return staged;
  staged.restore();
  throw new AppError(
    '有 ' + staged.failed.length + ' 份识别文件挪不动（上次没搬回原处或文件被占用），这次什么都没有清。要重启服务后才会自动搬回，再初始化。',
    409,
  );
}

/** 有工作区删不掉（库记录删不了，已搬回原处）：记一条审计，说清删了几份、哪几份没删掉 */
function recordPartial(f: ResetFiles, r: { count: number; failed: string[] }) {
  audit(f.store, f.actor, {
    action: 'business-reset-partial',
    entity: 'ai-imports',
    id: null,
    document: { scope: f.scope, resetId: f.resetId, count: r.count, failed: r.failed },
  });
}

/** 不在事务里：业务表已经提交，当场真删工作区，返回删了几份；有删不掉的记审计并拒绝，原件归档不删 */
export function commitWorkspacesNow(f: ResetFiles) {
  if (!f.staged) return 0;
  const r = f.staged.commit();
  if (!r.failed.length) return r.count;
  recordPartial(f, r);
  throw new AppError(
    (f.scope === 'all' ? '业务数据已清空；' : '') +
      '已清理' + r.count + '份AI工作区，另有' + r.failed.length + '份没删掉，原样留着。' +
      (f.scope === 'all' ? '原件归档暂未删除，处理完这几份后再初始化一次即可清掉。' : ''),
    409,
  );
}

/** 外层提交以后：真删工作区，全删掉了才删原件归档（导入台账已经清了）。在定时器里，出错只记审计和日志，不往外抛 */
export function finishLater(f: ResetFiles) {
  const r = f.staged?.commit();
  if (r?.failed.length) {
    const message = '[初始化] 外层已提交，有 ' + r.failed.length + ' 份AI工作区没删掉（原样留着），原件归档这次不删';
    try {
      recordPartial(f, r);
      console.error(message);
    } catch (e) {
      console.error(message + '（审计没有记上：' + errorMessage(e) + '）');
    }
    return;
  }
  if (f.archive) clearArchiveNow(f.store, f.actor, f.scope, f.resetId, f.archive);
}

/** 删除原件归档。失败不推翻已完成的初始化，只记警告，提示检查权限后再初始化一次。 */
export function clearArchiveNow(
  store: Store,
  actor: Actor,
  scope: string,
  resetId: string,
  clear: () => number,
): { archives: number; warning?: string } {
  try {
    const archives = clear();
    try {
      audit(store, actor, { action: 'business-reset-archive', entity: scope, id: null, document: { resetId, archives } });
    } catch (e) {
      // 原件已删，审计补记失败不影响结果；打日志留下没记上的这一笔
      console.error('[初始化] 原件归档已删除，审计没有记上：' + errorMessage(e));
    }
    return { archives };
  } catch (error) {
    const warning =
      '业务数据已清空，但原件归档没有删干净：' +
      (errorMessage(error) || '未知错误') +
      '。请检查目录权限后再初始化一次，或手动清理原件归档目录。';
    try {
      audit(store, actor, { action: 'business-reset-warning', entity: scope, id: null, document: { resetId, warning } });
    } catch (e) {
      // 警告已随结果返回；打日志留下没记上的这一笔
      console.error('[初始化] ' + warning + '（审计没有记上：' + errorMessage(e) + '）');
    }
    return { archives: 0, warning };
  }
}

/** 等外层事务结束的那一次初始化：哪个库、初始化编号和它那条审计；外层提交了办什么、回滚了（或没法核对）办什么 */
type Deferred = {
  store: Store;
  resetId: string;
  auditRow: number;
  committed: () => void;
  rolledBack: () => void;
};

/**
 * 外层事务结束后再删文件（识别工作区、原件归档）。node:sqlite 没有提交回调，所以等当前同步调用结束后检查：
 * 不在事务里、且本次初始化的审计行还在（说明已提交）才办 committed；审计行没了说明外层回滚，办 rolledBack。
 * 外层事务一直不结束（MAX_TRIES）、库已经关了、核对出错时没法知道提没提交，按回滚办：文件留着，下次初始化时会清掉。
 */
export function deferResetCleanup(deferred: Deferred) {
  const { store, resetId, auditRow, committed, rolledBack } = deferred;
  const db = store.db;
  let tries = 0;
  const attempt = () => {
    // 数据库已经关了（进程收尾、测试关库）：这次初始化的结果没法再核对
    if (!db.isOpen) return rolledBack();
    if (db.isTransaction) {
      if (++tries < MAX_TRIES) setTimeout(attempt, RETRY_MS).unref();
      else rolledBack();
      return;
    }
    let done: boolean;
    try {
      done = registries.auditHistory.hasEntry(store, {
        id: auditRow, action: 'business-reset', path: '$.resetId', value: resetId,
      });
    } catch (e) {
      // 在定时器里：往外抛会让进程退出
      console.error('[初始化] 核对外层事务有没有提交时出错，这次文件不删：' + errorMessage(e));
      return rolledBack();
    }
    if (done) committed();
    else rolledBack();
  };
  setImmediate(attempt);
}
