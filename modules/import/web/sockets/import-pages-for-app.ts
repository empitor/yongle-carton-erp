import type { UiComponent } from '../../../core/web/index';

/** 收件箱的一条收件：转订单窗上方对照原文用 */
type InboxRow = {
  id: number;
  version: number;
  status: string;
  senderName: string;
  conversation: string;
  text: string;
  fileName: string | null;
};

/** 装配按需加载的 AI 导入页，和填进插槽 InboxOrderDialog 的收件转订单窗 */
export type ImportPagesForApp = {
  OrderImportPage: UiComponent<object>;
  /**
   * 收件箱的一条转成订单：fileUrl 是原件的下载地址；createOrder 由收件箱给，新建订单并把这条收件标为已处理
   * （一个请求办成，requestId 是这个窗口的防重复请求号），回新订单的编号和单号
   */
  InboxOrderDialog: UiComponent<{
    row: InboxRow;
    fileUrl: string | null;
    createOrder(order: Record<string, unknown>, requestId: string): Promise<{ id: number; number: string }>;
    close(): void;
  }>;
};
