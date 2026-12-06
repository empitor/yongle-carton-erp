/**
 * 插座 documentsForApp：单据导出交给装配的（服务端；页面那边的叫 documentsWebForApp，在 web/sockets/）。导出的地址、启动前查字体、
 * 每日清理过期的导出文件内容。实现（server/index.ts）标注这个类型；验收测试在 modules/documents/tests/sockets/。
 */
import type { RequestAuth, Store, route } from '../../../core/server/index.js';

/** 挂地址的路由（基础的 route 往里写的那种） */
type Router = Parameters<typeof route>[0];

export type DocumentsForApp = {
  /** 单据导出的地址，挂在 /api/documents 下 */
  router: (store: Store, auth?: RequestAuth) => Router;
  /** 启动前查排版要的字体：Linux 上缺中文字体就抛错，不起服务 */
  checkFonts: () => void;
  /** 清掉过了保留天数的导出文件内容（导出记录本身留着），回清了几份 */
  purgeExportFiles: (store: Store) => number;
};
