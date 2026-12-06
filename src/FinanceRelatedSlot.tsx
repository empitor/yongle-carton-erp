import { lazy, Suspense, type ComponentProps, type ComponentType } from 'react';
import { financeViewer } from '../modules/core/shared/index';
import { useAuthState, type AuthState } from '../modules/core/web/index';

const FinanceSection = lazy(() => import('../modules/finance/web/related-pages').then((m) => ({ default: m.financeRelatedPagesForApp.FinanceRelated })));
type Props = ComponentProps<typeof FinanceSection>;

/** 没有财务查看权限时不渲染财务详情，也不加载它的页面代码。 */
export function FinanceRelatedSlot(props: Props) {
  return <FinanceRelatedFor auth={useAuthState()} section={FinanceSection} {...props} />;
}

export function FinanceRelatedFor({ auth, section: Section, ...props }: Props & {
  auth: Pick<AuthState, 'actor'> | null | undefined;
  section: ComponentType<Props>;
}) {
  return financeViewer(auth?.actor) ? <Suspense fallback={null}><Section {...props} /></Suspense> : null;
}
