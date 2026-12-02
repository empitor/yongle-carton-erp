import { Suspense } from 'react';
import { canViewFinance, useAuthState } from './auth-state';
import { useSlots } from './slots';

type FinanceRelatedProps = { kind: 'orders' | 'delivery' | 'arrival'; id: number };

/** 财务段：没有财务查看权限的账号不渲染，也就不下载财务段的包。 */
export function FinanceRelatedSlot(props: FinanceRelatedProps) {
  return <FinanceRelatedFor auth={useAuthState()} {...props} />;
}

export function FinanceRelatedFor({ auth, ...props }: FinanceRelatedProps & { auth: Parameters<typeof canViewFinance>[0] }) {
  const Impl = useSlots().FinanceRelated;
  return Impl && canViewFinance(auth) ? (
    <Suspense fallback={null}>
      <Impl {...props} />
    </Suspense>
  ) : null;
}
