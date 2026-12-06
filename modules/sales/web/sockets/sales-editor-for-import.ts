import type { Customer, Order, Product, RecordsApi } from '../../shared/index.js';
import type { UiComponent, VersionedForm } from '../../../core/web/index';

/** 表单上方对照的原文和原文件下载链接；只用于对照，不发给模型 */
export type OrderSource = {
  title: string;
  meta?: string;
  hint?: string;
  text?: string;
  file?: { name: string; url: string };
};

export type OrderEditorProps = {
  value?: Order;
  loading?: boolean;
  source?: OrderSource;
  /** 从客户或产品“新建订单”时带进来的内容；只用于新建 */
  preset?: { customerId?: number; productIds?: number[] };
  customers: Customer[];
  products: Product[];
  close: () => void;
  /**
   * 换掉新建订单的那一步（收件箱的从收件新建：订单和“已处理”一个请求办成），回新订单的编号和单号。
   * 只用于新建；不给就走订单自己的新建接口。出错照常显示在窗里。
   */
  create?: (
    form: VersionedForm<Omit<RecordsApi['POST /orders']['body'], 'requestId'>>,
    requestId: string,
  ) => Promise<Pick<Order, 'id' | 'number'>>;
  saved: (record: Pick<Order, 'id' | 'number'>, message: string) => void | Promise<void>;
};

/** 识别导入（收件箱转订单）按需加载的订单编辑窗 */
export type SalesEditorForImport = { OrderEditor: UiComponent<OrderEditorProps> };
