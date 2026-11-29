import { lazy, Suspense, useEffect, useEffectEvent, useState } from 'react';
import { pageParams } from '../../shared/core/index';
import type { Customer, Order, Product } from '../../shared/business/index';
import { emit, readOnlyNotice } from '../ui/index';

// 编辑窗点了才用，按需加载
const CustomerEditor = lazy(() => import('../editors/CustomerEditor'));
const OrderEditor = lazy(() => import('../editors/OrderEditor'));
const ProductEditor = lazy(() => import('../editors/ProductEditor'));

/** 订单、客户、产品页开着的编辑窗：编辑哪一条，或新建（订单可以带客户、产品） */
export type RecordEditor =
  | { kind: 'customers'; value?: Customer }
  | { kind: 'products'; value?: Product }
  | { kind: 'orders'; value?: Order; preset?: { customerId?: number; productIds?: number[] } }
  | null;

/** #orders?create=1 新建订单时的预填：从客户、产品“新建订单”过来的客户或产品；不是新建订单的地址给 null */
export function orderCreatePreset(routeKey: string) {
  const { create, customer, products } = pageParams('orders', routeKey);
  return create ? { customerId: customer, productIds: products } : null;
}

/**
 * 编辑窗开哪个：换页就关；#orders?create=1 打开新建订单（只读账号只说一句为什么）。
 * 业务数据变了不重读开着的那条：编辑窗一直用打开时读到的内容和版本号，填的不丢；
 * 别处先改过的，保存时服务端按版本号拒收，编辑窗照常显示原因。
 */
export function useRecordEditor({
  page,
  routeKey,
  signedIn,
  canCreate,
  notify,
}: {
  page: string;
  routeKey: string;
  signedIn: boolean;
  canCreate: boolean;
  notify: (message: string, tone?: 'done' | 'error') => void;
}) {
  const [editor, setEditor] = useState<RecordEditor>(null);
  // 只跟着页面、地址、登录和权限打开；提示用当时最新的那个函数
  const say = useEffectEvent(notify);
  // 切换页面时关闭上一页的编辑窗；必须排在下面的 create=1 之前，否则会关掉刚打开的新建窗。
  useEffect(() => {
    setEditor(null);
  }, [page]);
  useEffect(() => {
    const preset = orderCreatePreset(routeKey);
    if (page !== 'orders' || !preset || !signedIn) return;
    if (!canCreate) {
      say(readOnlyNotice, 'error');
      return;
    }
    setEditor({ kind: 'orders', preset });
  }, [page, routeKey, signedIn, canCreate]);
  return { editor, setEditor };
}

/**
 * 带着产品新建订单（#orders?create=1&products=）时产品列表还没读到（整页刷新后）：先不开窗。
 * 订单编辑窗的产品行在开窗那一刻按产品列表定下，这时开窗产品行就丢了；读到过产品以后重读时不再等。
 */
export function waitsForProducts(editor: RecordEditor, hasProducts: boolean, loading: boolean) {
  return editor?.kind === 'orders' && !editor.value && !!editor.preset?.productIds?.length && loading && !hasProducts;
}

/** 客户、产品、订单的编辑窗，以及告诉助手当前打开的是哪条记录。保存后关窗、提示，列表靠“业务数据变了”重读。 */
export default function RecordEditors({
  editor,
  setEditor,
  customers,
  products,
  loading,
  routeKey,
  notify,
}: {
  editor: RecordEditor;
  setEditor: (editor: RecordEditor) => void;
  customers: Customer[];
  products: Product[];
  /** 列表还在读：订单编辑窗等客户、产品读到 */
  loading: boolean;
  routeKey: string;
  notify: (message: string, tone?: 'done' | 'error') => void;
}) {
  const close = () => setEditor(null);
  const saved = () => {
    emit('erp-business-changed');
    setEditor(null);
    notify('已保存到本机数据库');
  };
  return (
    <>
      {editor?.value && (
        <span
          data-agent-module={editor.kind}
          data-agent-record={editor.value.id}
          data-agent-label={'number' in editor.value ? editor.value.number : editor.value.name}
          style={{ position: 'fixed', width: 1, height: 1, left: 0, top: 0 }}
        />
      )}
      <Suspense fallback={<p role="status">正在打开…</p>}>
        {editor?.kind === 'customers' && <CustomerEditor value={editor.value} close={close} saved={saved} />}
        {editor?.kind === 'products' && (
          <ProductEditor value={editor.value} customers={customers} close={close} saved={saved} />
        )}
        {editor?.kind === 'orders' && !waitsForProducts(editor, products.length > 0, loading) && (
          <OrderEditor
            loading={loading}
            key={editor.value ? editor.value.id : 'new:' + routeKey}
            value={editor.value}
            preset={editor.preset}
            customers={customers}
            products={products}
            close={close}
            saved={(_, message) => {
              emit('erp-business-changed');
              setEditor(null);
              notify(message);
            }}
          />
        )}
      </Suspense>
    </>
  );
}
