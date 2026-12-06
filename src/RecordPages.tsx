import { Suspense, useEffect, useState, type ComponentProps } from 'react';
import { ErrorBoundary, PageHeading, type AuthState } from '../modules/core/web/index';
import { DashboardPage, FlowPage, OperationsPage, SalesPages, TrashPage } from './lazy-pages';

type TrashSelection = ComponentProps<typeof TrashPage>['selection'];

const salesPages: readonly string[] = ['orders', 'customers', 'products'];
export const isRecordPage = (page: string) => salesPages.includes(page) || page === 'dashboard' || page === 'trash';

function ArchivedRecords({ selection }: { selection: TrashSelection }) {
  if (selection.flow) return <FlowPage key={selection.flow} mode={selection.flow} recycle />;
  const { entity } = selection;
  if (entity === 'stock_items') return <OperationsPage key={entity} mode="warehouse" recycle />;
  if (entity === 'purchases' || entity === 'suppliers') return <OperationsPage key={entity} mode={entity} recycle />;
  return null;
}

type Props = {
  page: string; routeKey: string; auth: AuthState; financeOnly: boolean; canCreate: boolean; title: string;
  notify: (message: string, tone?: 'done' | 'error') => void;
};

export default function RecordPages(props: Props) {
  const { page, title } = props;
  const [selection, setSelection] = useState<TrashSelection>({ entity: 'orders', flow: null });
  const [archiveChange, setArchiveChange] = useState(0);
  const changeSelection = (next: TrashSelection) => {
    setSelection(next);
    if (!next.flow) setArchiveChange((version) => version + 1);
  };
  const showTrash = page === 'trash';
  const salesActive = salesPages.includes(page) || showTrash;
  const [visitedSales, setVisitedSales] = useState(salesActive);
  useEffect(() => { if (salesActive) setVisitedSales(true); }, [salesActive]);
  return (
    <>
      {(page === 'dashboard' || showTrash) && (
        <ErrorBoundary key={page}>
          <Suspense fallback={<p role="status">正在打开页面…</p>}>
            <PageHeading title={title} />
            {page === 'dashboard' && <DashboardPage />}
            {showTrash && (
              <>
                <TrashPage selection={selection} change={changeSelection} />
                <ArchivedRecords selection={selection} />
              </>
            )}
          </Suspense>
        </ErrorBoundary>
      )}
      {(salesActive || visitedSales) && (
        <Suspense fallback={salesActive ? <p role="status">正在打开页面…</p> : null}>
          <SalesPages {...props} trashEntity={selection.entity} archiveChange={archiveChange} showTrash={showTrash && !selection.flow} />
        </Suspense>
      )}
    </>
  );
}
