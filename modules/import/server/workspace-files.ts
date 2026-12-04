import { rm, rename, mkdir } from 'node:fs/promises';
import { existsSync, mkdirSync, renameSync, readdirSync, rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { AppError, failureMessage, requireLocalAdministrator } from '../../core/server/index.js';
import type { Actor, ArchiveTarget } from '../../core/server/index.js';
import { errorMessage } from '../../core/shared/index.js';
import type { ImportRepository } from './repository.js';
import type { WorkspaceStore } from './workspace-store.js';
import type { Workspace } from './workspace-document.js';
import { WORKSPACE_FIRST_VERSION, workspaceDeleteSchema, workspaceId } from '../shared/index.js';

/**
 * 识别工作区的归档和永久删除。软删除只有“归档”一种：文件和识别结果原地保留，列表里不再出现，
 * 在“历史与归档”里能恢复；永久删除只给本机管理员，先把原件目录搬到 _deleting 再删库，库写失败就搬回去。
 */

/**
 * 重启修复：永久删除、初始化搬到一半的，库里还有就搬回去，库里没有就删掉。
 * 搬不回的（原处被占着等）不挡启动：留在原地不动、记一行日志，返回它们的编号（调用方标成正在删除）。
 */
export function repairWorkspaceFiles(directory: string, repo: ImportRepository) {
  const staging = resolve(directory, '_deleting'),
    stuck: string[] = [];
  if (!existsSync(staging)) return stuck;
  for (const id of readdirSync(staging)) {
    if (!workspaceId.safeParse(id).success) continue;
    const target = resolve(staging, id);
    if (dirname(target) !== staging) continue;
    if (!repo.has(id)) {
      rmSync(target, { recursive: true, force: true });
      continue;
    }
    try {
      renameSync(target, resolve(directory, id));
    } catch (e) {
      stuck.push(id);
      console.error('[识别导入] 识别文件 ' + id + ' 上次删除或初始化时没搬回原处，这次启动也没搬回（原处已有同名目录或被占用），原件留在 _deleting 里没动：' + errorMessage(e));
    }
  }
  return stuck;
}

/** 两个目录位置，路径越界就拒绝 */
function paths(store: WorkspaceStore, id: string) {
  const base = resolve(store.options.directory),
    active = resolve(base, id),
    stage = resolve(base, '_deleting', id);
  return { base, active, stage, ok: dirname(active) === base && dirname(stage) === resolve(base, '_deleting') };
}

/** 归档：取消正在进行的识别，标成已归档，能恢复。权限由调用方查（业务编辑权限就行）。 */
export function archiveWorkspace(store: WorkspaceStore, id: string, revision: number) {
  const w = store.load(id);
  if (store.importing.has(id)) throw new AppError('正在提交正式导入，请稍后归档。', 409);
  store.check(w, revision, true);
  store.busy.get(id)?.abort();
  if (w.arrivalSourceId) store.abortArrival(w.arrivalSourceId);
  w.archived = true;
  store.save(w, revision, 'archive');
  return store.get(id);
}
/**
 * 归档、恢复走全站同一份做法（modules/core/server/records/archive.ts 的 changeArchive）；这里只给识别文件存在哪、怎么打标记：
 * 编号是 UUID，版本是工作区的 revision（从 0 起），审计记在工作区自己的修改记录里。
 */
export function workspaceArchiveTarget(store: WorkspaceStore): ArchiveTarget<string, Workspace> {
  return {
    id: workspaceId,
    firstVersion: WORKSPACE_FIRST_VERSION,
    load(id) {
      const w = store.repo.get(id);
      return w ? { label: '识别文件', version: w.revision, archived: !!w.archived, row: w } : undefined;
    },
    blocked: (id) => (store.importing.has(id) ? '正在提交正式导入，请稍后归档。' : null),
    write(id, archive, _actor, found) {
      if (archive) archiveWorkspace(store, id, found.row.revision);
      else unarchiveWorkspace(store, id);
    },
    // 一份只写一次工作区库，本身就是整条成或不成
    transaction: (job) => job(),
  };
}
/** 从归档恢复到列表里。权限由调用方查。 */
export function unarchiveWorkspace(store: WorkspaceStore, id: string) {
  const w = store.load(id);
  w.archived = false;
  store.save(w, w.revision, 'restore-archive');
  return store.get(id);
}
/** 永久删除一份（归档的或没归档的都行），只给本机管理员。 */
export async function deleteWorkspace(store: WorkspaceStore, id: string, revision: number | undefined, who: Actor) {
  requireLocalAdministrator(who);
  workspaceId.parse(id);
  const w = store.repo.deletionFacts(id);
  if (w && revision !== undefined && w.revision !== revision) throw new AppError('工作区版本已变化，请刷新。', 409);
  if (store.importing.has(id)) throw new AppError('工作区正在提交数据库事务，请完成后重试删除。', 409);
  store.busy.get(id)?.abort();
  if (w?.arrivalSourceId) store.abortArrival(w.arrivalSourceId);
  store.deleting.add(id);
  const p = paths(store, id);
  if (!p.ok) throw new AppError('工作区路径异常。');
  const source = existsSync(p.active) ? p.active : null;
  try {
    await mkdir(resolve(p.base, '_deleting'), { recursive: true });
    if (source) await rename(source, p.stage);
    try {
      store.repo.physicalDelete(id);
    } catch (e) {
      if (source) await rename(p.stage, source);
      throw e;
    }
    await rm(p.stage, { recursive: true, force: true });
    return { id, deleted: true, recoverable: false };
  } finally {
    store.deleting.delete(id);
  }
}
/** 批量永久删除，逐份给结果（和归档一样的 { id, success, message }）。只给本机管理员。 */
export async function deleteMany(store: WorkspaceStore, raw: unknown, who: Actor) {
  requireLocalAdministrator(who);
  const { items } = workspaceDeleteSchema.parse(raw);
  const results = [];
  for (const item of items) {
    try {
      await deleteWorkspace(store, item.id, item.version, who);
      results.push({ id: item.id, success: true, message: '已从数据库和文件系统删除' });
    } catch (e) {
      results.push({
        id: item.id,
        success: false,
        message: failureMessage(e, '永久删除识别文件 ' + item.id, '删除失败，原文件保留，请刷新后重试。'),
      });
    }
  }
  return { results };
}
/**
 * 初始化清空时搬进 _deleting 的一批：库记录还在、标着正在删除（不能再存）。
 * commit 删库记录和搬走的目录，删不掉记录的那份搬回原处；restore 全部搬回原处（初始化没办成或被外层回滚）。
 * 两样只能调一次。搬不回原处的那份一直标着正在删除（再初始化被拦下），进程中途断了也一样，
 * 重启时 repairWorkspaceFiles 按库里还有记录把它们搬回去。
 */
export type StagedWorkspaces = {
  /** 搬好了的几份 */
  staged: string[];
  /** 搬不动的几份（路径异常、改名失败、_deleting 里已有它没搬回的原件），原样留着 */
  failed: string[];
  commit(): { count: number; failed: string[] };
  restore(): void;
};
/** 搬进 _deleting 的一份：原来有没有原件目录（没有的不用搬回） */
type Moved = { id: string; p: ReturnType<typeof paths>; had: boolean };

/**
 * 初始化：先把全部识别工作区（含失败记录）搬进 _deleting，等初始化确实办成（外层事务也提交了）再 commit 真删，
 * 没办成就 restore。工作区库和文件不跟业务库同一个事务，所以分两步。正在跑的到货识别真删时才停（搬回去的接着跑）。
 * 与逐条 deleteWorkspace 分离，避免级联/版本校验把“批量清空”拖成几十次失败。
 */
export function stageAllWorkspaces(store: WorkspaceStore, who: Actor): StagedWorkspaces {
  requireLocalAdministrator(who);
  const ids = store.repo.allIds(),
    failed: string[] = [],
    moved: Moved[] = [];
  const busy = ids.filter((id) => store.importing.has(id) || store.busy.has(id));
  if (busy.length) throw new AppError('部分工作区正在识别或提交，请稍后重试批量清理。', 409);
  // 标着正在删除的：上次没搬回原处（一直等到重启修复），或上一次初始化还在等外层提交（转眼就好）；再搬会动到搬走的原件
  const deleting = ids.filter((id) => store.deleting.has(id));
  if (deleting.length)
    throw new AppError(
      '有 ' + deleting.length + ' 份识别文件上次没搬回原处，要重启服务后才会自动搬回，再初始化（刚点过初始化的，稍等再试）。',
      409,
    );
  mkdirSync(resolve(store.options.directory, '_deleting'), { recursive: true });
  for (const id of ids) {
    if (!workspaceId.safeParse(id).success) continue;
    const p = paths(store, id);
    if (!p.ok) {
      failed.push(id);
      continue;
    }
    // _deleting 里已经有它（库里还有记录：之前删除或初始化没搬回原处的原件，重启时搬回）：不动它，算搬不动
    if (existsSync(p.stage)) {
      failed.push(id);
      continue;
    }
    store.deleting.add(id);
    try {
      const had = existsSync(p.active);
      if (had) renameSync(p.active, p.stage);
      moved.push({ id, p, had });
    } catch {
      store.deleting.delete(id);
      failed.push(id);
    }
  }
  return {
    staged: moved.map((m) => m.id),
    failed,
    commit: () => commitStaged(store, moved),
    restore: () => moved.forEach((m) => putBack(store, m)),
  };
}
/** 真删搬走的那几份：先删库记录，删不掉的搬回原处算失败；记录删了、目录删不掉的留在 _deleting，重启时清掉 */
function commitStaged(store: WorkspaceStore, moved: Moved[]) {
  let count = 0;
  const failed: string[] = [];
  for (const m of moved) {
    try {
      const w = store.repo.deletionFacts(m.id);
      if (w?.arrivalSourceId) store.abortArrival(w.arrivalSourceId);
      store.repo.physicalDelete(m.id);
    } catch {
      putBack(store, m);
      failed.push(m.id);
      continue;
    }
    store.deleting.delete(m.id);
    count++;
    try {
      rmSync(m.p.stage, { recursive: true, force: true });
    } catch (e) {
      // 记录已经删了，这一份算删掉；剩下的目录重启时 repairWorkspaceFiles 按库里没有记录删掉
      console.error('[初始化] 识别工作区 ' + m.id + ' 的原件目录没删掉，留在 _deleting 里，下次启动时清掉：' + errorMessage(e));
    }
  }
  return { count, failed };
}
/**
 * 搬回原处。搬不回的留在 _deleting、一直标着正在删除（打不开、存不了，再初始化被拦下，不会被当成残余删掉），
 * 库里还有记录，重启时 repairWorkspaceFiles 搬回去
 */
function putBack(store: WorkspaceStore, m: Moved) {
  try {
    if (m.had) renameSync(m.p.stage, m.p.active);
  } catch (e) {
    console.error('[初始化] 识别工作区 ' + m.id + ' 没搬回原处，留在 _deleting 里，下次启动时搬回：' + errorMessage(e));
    return;
  }
  store.deleting.delete(m.id);
}
/**
 * 初始化清空导入台账后，原件归档没有任何记录再引用，跟着清掉，不把客户文件留在服务器上。
 * 只删归档目录下按文件哈希命名的子目录，目录本身保留。返回删掉的原件份数。
 */
export function clearArchive(base: string, who: Actor) {
  requireLocalAdministrator(who);
  if (!existsSync(base)) return 0;
  let count = 0;
  for (const name of readdirSync(base)) {
    const target = resolve(base, name);
    if (dirname(target) !== base) continue;
    rmSync(target, { recursive: true, force: true });
    count++;
  }
  return count;
}
/** 用同一原件另建一份工作区，带上识别结果和匹配 */
export async function forkWorkspace(store: WorkspaceStore, id: string, who: Actor) {
  requireLocalAdministrator(who);
  const old = store.load(id),
    original = await store.original(id);
  if (store.isBusy(id) || store.importing.has(id)) throw new AppError('请先等待或取消正在执行的任务。', 409);
  const created = await store.upload(original.bytes, original.fileName, true, old.mode),
    next = store.load(created.workspace.id);
  next.draft = structuredClone(old.draft);
  next.mode = old.mode;
  next.mapping = structuredClone(old.mapping);
  next.arrivalSourceId = old.arrivalSourceId;
  next.arrivalDocId = null;
  next.task = { state: next.draft ? 'ready' : 'uploaded' };
  store.save(next, next.revision, 'fork');
  return store.get(next.id);
}
