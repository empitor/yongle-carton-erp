/**
 * 数据管理要使用方给的东西的形状（纯形状，不挂在哪个插座值上）：识别导入总入口里数据管理用的那几样。
 * 页面的地址（插座 adminForApp，装配给）和交给助手的工具（插座 adminForAssistant 的 Own，助手给）要的是同一种东西，都按这里写；
 * 装配建的识别导入总入口就是它。数据管理不引识别导入的服务端，只用它的共用层。
 */
import type { Actor } from '../../../core/server/index.js';
import type { ArchiveResult } from '../../../core/shared/index.js';
import type { ArchivedWorkspace, ImportWorkspaceView, UnreadableWorkspace, WorkspaceSummary } from '../../../import/shared/index.js';

/**
 * 初始化时搬到一旁的全部工作区：staged 搬好了的、failed 搬不动的（原样留着）；
 * 初始化办成了 commit 真删（回删了几份、哪几份没删掉），没办成 restore 搬回去
 */
export type StagedWorkspaces = {
  staged: string[];
  failed: string[];
  commit(): { count: number; failed: string[] };
  restore(): void;
};

/** 识别文件的管理（列、打开、复制、归档恢复、永久删除）和一键清空用的识别导入服务，和 AI 导入页同一套 */
export type AdminImports = {
  /** 在用的、归档的、读不出来的识别文件 */
  workspaceLists(): { active: WorkspaceSummary[]; archived: ArchivedWorkspace[]; unreadable: UnreadableWorkspace[] };
  /** 打开一份（页面看到的样子） */
  get(id: string): ImportWorkspaceView;
  /** 读一份存着的（出卡片时写文件名、识别状态，取这时的版本）；找不到报 404 */
  load(id: string): ImportWorkspaceView;
  /** 用同一原件另建一份，带上识别结果和匹配 */
  forkWorkspace(id: string, who: Actor): Promise<ImportWorkspaceView>;
  /** 归档、恢复（全站同一份做法，按看到时的版本） */
  changeArchive(raw: unknown, who: Actor | null | undefined): ArchiveResult<string>;
  /** 永久删除（只给本机管理员）：逐份办，没办成的写原因 */
  deleteMany(raw: unknown, who: Actor): Promise<{ results: { id: string; success: boolean; message: string }[] }>;
  /** 初始化：全部工作区先搬到一旁（只给本机管理员；有正在识别或提交的拒绝） */
  stageAllWorkspaces(who: Actor): StagedWorkspaces;
  /** 初始化：删掉正式导入的原件归档，回删了几项（只给本机管理员） */
  clearArchive(who: Actor): number;
};
