import { rows } from '../schema/rows.js';
// 只管：账号删掉以后，清掉助手里他名下的东西——对话（连消息、附件、确认卡片、运行记录）、长期记忆、按账号的设置。
// 每日清理调（manager.purgeRemovedAccounts，装配在 server/index.ts）。账号模块在助手下层，删账号时不通知助手，
// 所以这里拿建助手时给的账号清单（ToolServices.accounts）对一遍：账号库里已经没有的就是删掉了的。账号编号是随机的、不复用。
// 删之前拍删除前快照（拍不成这一轮不清）；会话照删会话的同一份做法删（conversation.ts 的 deleteThreadRows），
// 传到 DeepSeek 的附件同一个事务里记下、提交后由 manager 去删。审计（assistant_audit）只加不删。
// 清完记一条 account.removed（completed）；清不掉的记一条 failed、打一次日志，7 天内不再试：免得天天为它拍快照、把别的快照挤掉。
import type { Store } from '../../core/server/index.js';
import { exists, inSavepoint, many, snapshotBeforeDestructive } from '../../core/server/index.js';
import { DAY_MS, errorMessage } from '../../core/shared/index.js';
import { deleteThreadRows } from './conversation.js';
import type { AssistantAccountSettings } from './account-settings.js';
import type { AssistantMemory } from './memory-store.js';

const userRow = rows.assistant_threads.pick({ user_id: true });
const threadRow = rows.assistant_threads.pick({ id: true });
/** 清不掉的账号隔几天再试 */
const FAILED_RETRY_DAYS = 7;
const FAILED_RETRY_MS = FAILED_RETRY_DAYS * DAY_MS;

/** 助手里留着东西的账号：有会话的、有记忆的（业务库），存过设置的（助手设置库） */
function accountsWithData(store: Store, settings: AssistantAccountSettings) {
  const found = many(store.db, userRow, 'SELECT user_id FROM assistant_threads UNION SELECT user_id FROM assistant_memories');
  return new Set([...found.map((r) => r.user_id), ...settings.users()]);
}
const threadsOf = (store: Store, userId: string) =>
  many(store.db, threadRow, 'SELECT id FROM assistant_threads WHERE user_id=?', userId).map((t) => t.id);
/** 7 天内清不掉过：记在“将来”的失败（时钟往回拨过）不算，不然要多等回拨的那几天 */
function failedLately(store: Store, userId: string) {
  const now = Date.now();
  return exists(
    store.db,
    "SELECT 1 FROM assistant_audit WHERE user_id=? AND tool='account.removed' AND state='failed' AND created_at>? AND created_at<=?",
    userId,
    new Date(now - FAILED_RETRY_MS).toISOString(),
    new Date(now).toISOString(),
  );
}
/** 记进助手自己的审计（assistant_audit，和工具调用、删会话记在一起），不是修改历史（business_audit） */
const logRemoval = (store: Store, userId: string, state: 'completed' | 'failed', document: object) =>
  store.db
    .prepare('INSERT INTO assistant_audit(user_id,thread_id,tool,state,document,created_at) VALUES(?,NULL,?,?,?,?)')
    .run(userId, 'account.removed', state, JSON.stringify(document), new Date().toISOString());

/**
 * 清一个账号：业务库那边（会话、记忆）在一个保存点里，提交以后再删助手设置库里的设置，都删完才记 completed；
 * 业务库那边出错整段退回，设置也不删；只有删设置出错时业务库那边已清，只记 failed，下次再试时清掉设置。
 */
function purgeAccount(store: Store, memory: AssistantMemory, settings: AssistantAccountSettings, userId: string) {
  const threads = threadsOf(store, userId);
  const memories = inSavepoint(store.db, () => {
    deleteThreadRows(store, userId, threads);
    return memory.clear(userId);
  });
  settings.forgetAccount(userId);
  logRemoval(store, userId, 'completed', { threads: threads.length, memories });
}

/** 清不掉的账号记日志和一条失败审计；失败审计也写不进时另记一行日志，不中断这一轮（没记下的下次每日清理就再试） */
function reportFailure(store: Store, userId: string, error: unknown) {
  console.error('[助手] 已删账号 ' + userId + ' 的助手数据没清掉，7 天后的每日清理再试：' + errorMessage(error));
  try {
    logRemoval(store, userId, 'failed', { error: errorMessage(error) });
  } catch (auditError) {
    console.error('[助手] 已删账号 ' + userId + ' 清不掉的审计没写进，下次每日清理会再试：' + errorMessage(auditError));
  }
}

/**
 * 把 live（账号库里现在有的账号编号，不能是空的）以外的账号在助手里的东西清掉，返回清了几个账号。
 * 有会话正在回复（busy 里的会话编号）的账号、7 天内清不掉过的账号这次跳过。真有要清的才拍删除前快照，拍不成就抛错、一个都不清。
 * 一个账号清不掉记日志和一条失败审计，接着清别的。
 */
export function purgeRemovedAccounts(
  store: Store,
  memory: AssistantMemory,
  settings: AssistantAccountSettings,
  live: ReadonlySet<string>,
  busy: ReadonlySet<string>,
) {
  const targets = [...accountsWithData(store, settings)].filter(
    (userId) => !live.has(userId) && !threadsOf(store, userId).some((id) => busy.has(id)) && !failedLately(store, userId),
  );
  if (!targets.length) return 0;
  snapshotBeforeDestructive(store, 'assistant-account-cleanup');
  let purged = 0;
  for (const userId of targets)
    try {
      purgeAccount(store, memory, settings, userId);
      purged++;
    } catch (error) {
      reportFailure(store, userId, error);
    }
  return purged;
}
