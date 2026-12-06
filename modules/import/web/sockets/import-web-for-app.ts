import type { ImportWorkspaceView as Workspace, ImportsApi } from '../../shared/index';

/** 文件列表里的一份识别文件（识别文件列表接口返回的摘要） */
export type FileItem = {
  id: string;
  fileName: string;
  createdAt: string;
  task?: Workspace['task'];
  hasDraft?: boolean;
  mode?: 'order' | 'arrival';
  arrivalDocId?: number | null;
  arrivalSourceId?: string | null;
  arrivalStatus?: string;
  arrivalNumber?: string | null;
  imported?: Workspace['imported'];
  historyImport?: Workspace['imported'];
};
/** 回给安卓 App 的分享结果：收下了、拒收、一份传上去了（重复的也算）、一份没传成 */
export type ShareReply =
  | { type: 'share-ready'; shareId: string }
  | { type: 'share-rejected'; shareId: string; message: string }
  | { type: 'share-uploaded'; shareId: string; index: number; duplicate: boolean }
  | { type: 'share-failed'; shareId: string; index: number; message: string };

/**
 * 装配用的：插槽 aiFiles（今日页、导航角标的待处理识别文件）、workspaceFiles（数据管理归档、恢复、删除识别文件）、
 * linePrice（助手订单任务卡的明细单价），和安卓 App 分享进来的文件
 */
export type ImportWebForApp = {
  aiFiles: {
    /** 还要人处理的识别文件 */
    open(): Promise<ImportsApi['GET /ai/imports']['response']['workspaces']>;
    /** 这份文件到哪一步了（一句话）；job 是正在进行的识别提示 */
    note(file: FileItem, job?: string): string;
  };
  workspaceFiles: {
    /** 归档、恢复、永久删除几份识别文件（逐份回成没成）；token 是页面凭证，不给就先读一次 */
    change(
      action: 'archive' | 'restore' | 'delete',
      items: { id: string; version: number }[],
      token?: string,
    ): Promise<ImportsApi['POST /ai/imports/delete-many' | 'POST /ai/imports/batch']['response']>;
  };
  /** 导入预览里明细单价给人看的写法：有精确单价按全站单价写法，只有分的按分换成元，都没有写“待定” */
  linePrice(line: { unitPriceExact?: string | null; unitPriceCents?: number | null }): string;
  /** 收安卓 App 通道上的分享消息，结果用 send 回给 App；不是分享消息返回 false */
  receiveAppShare(raw: unknown, send: (reply: ShareReply) => void): boolean;
  /**
   * 告诉分享收件处现在的账号：登录后的外壳给能不能进 AI 导入，登录页给 null（没登录）。
   * 返回登录页上要说的一句（没登录时收到了分享：收到几份、登录后传），没有是 null
   */
  useAppShareAccount(allowed: boolean | null): string | null;
};
