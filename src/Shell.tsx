import { Suspense, useMemo, useState } from 'react';
import { AlertCircle, Check, Info } from 'lucide-react';
import { APP_VERSION, financeOnlyAccount, financeViewer, pageHref, superAdminAccount } from '../modules/core/shared/index';
import { isFinancePage } from '../modules/finance/shared/index';
import {
  BrandLogo,
  canEditBusiness,
  ErrorBoundary,
  FormMessage,
  PageHeading,
  pageRefresh,
  SlotProvider,
  useBackLayer,
  useSlots,
  type AuthState,
  pageKit,
} from '../modules/core/web/index';
import { withShellSlots } from './slots';
import { useAppHome } from './app-bridge';
import { FilingLine } from './FilingLine';
import Navigation from './Navigation';
import AppTopbar from './AppTopbar';
import { MobileSubNav, MobileTabBar, useMobileTables } from './mobile/MobileNav';
import { useAppContentStretch } from './mobile/content-stretch';
import CommandPalette from './CommandPalette';
import { importWebForApp } from '../modules/import/web/index';
import { adminWebForApp } from '../modules/admin/web/index';
import {
  AccountManagement,
  AiSettingsHub,
  FinancePages,
  FlowPage,
  GlobalAssistant,
  InboxPage,
  OperationsPage,
  OrderImportPage,
} from './lazy-pages';
import RecordPages, { isRecordPage } from './RecordPages';
import { systemWebForApp } from '../modules/system/web/index';
import {
  homePage,
  ownHeading,
  pageAllowed,
  settingsTabsOf,
  useHashPage,
  useNavCounts,
  useAutoReloadPage,
  useNotice,
  usePaletteShortcut,
  useReloadOnAccountSwitch,
  type Notice,
  type Page,
} from './app-shell';

const { pageTitle } = pageKit;

type ShellProps = { auth: AuthState; actor: NonNullable<AuthState['actor']> };

/** 登录以后的外壳，App 登录后才按需加载这一份：在入口给的插槽上补齐业务模块的插槽（src/slots.ts）。 */
export default function ShellWithSlots(props: ShellProps) {
  const loginSlots = useSlots();
  const slots = useMemo(() => withShellSlots(loginSlots), [loginSlots]);
  return (
    <SlotProvider value={slots}>
      <Shell {...props} />
    </SlotProvider>
  );
}

/** 登录以后：侧栏导航、顶栏、当前页面、底部提示、全局助手和搜索面板。 */
function Shell({ auth, actor }: ShellProps) {
  const superMode = !!actor.superAdminMode,
    // 出纳这类纯财务账号只看财务页面，业务数据也不加载（后端同样会拒绝）。
    financeOnly = financeOnlyAccount(actor),
    finance = financeViewer(auth.actor),
    canCreate = canEditBusiness(auth);
  useReloadOnAccountSwitch(actor.id);
  useMobileTables();
  useAppContentStretch();
  const { page, routeKey } = useHashPage(financeOnly);
  // 服务器升级后这一页能不能自己刷新（登记在 app-shell.ts 的 AUTO_RELOAD_PAGES）
  useAutoReloadPage(page);
  const counts = useNavCounts(actor.id, financeOnly);
  const { notice, notify } = useNotice();
  const [menu, setMenu] = useState(false),
    [palette, setPalette] = useState(false);
  usePaletteShortcut(() => setPalette((v) => !v));
  const navigate = (target: string) => {
    location.hash = target;
    setMenu(false);
  };
  // 安卓 App 的返回键：手机侧边菜单开着先关菜单；没有弹层时回首页
  useBackLayer(() => setMenu(false), { active: menu });
  const home = homePage(financeOnly);
  useAppHome(page === home, () => navigate(pageHref(home)));
  // 安卓 App 分享来的文件：这个账号进不了 AI 导入就回绝
  importWebForApp.useAppShareAccount(pageAllowed('ai-import', financeOnly));
  return (
    <div className="shell">
      <aside className={menu ? 'sidebar open' : 'sidebar'}>
        <a className="brand" href={pageHref('dashboard')} title="宁波甬勒包装制品有限公司">
          <BrandLogo size={28} />
          <span className="brand-name">甬勒包装</span>
        </a>
        <Navigation
          page={page}
          route={routeKey}
          navigate={navigate}
          inboxCount={counts.inbox}
          importCount={counts.imports}
          finance={finance}
          financeOnly={financeOnly}
          accounts={superAdminAccount(actor)}
          settings={settingsTabsOf(actor).length > 0}
          accountRequests={auth.pendingRequests || 0}
        />
      </aside>
      {menu && <div className="mobile-backdrop" onClick={() => setMenu(false)} />}
      <div className="main">
        <AppTopbar
          financeOnly={financeOnly}
          canCreate={canCreate}
          inboxCount={counts.inbox}
          toggleMenu={() => setMenu(!menu)}
          openPalette={() => setPalette(true)}
        />
        <main className={page === 'ai-import' ? 'import-main' : ''}>
          <MobileSubNav page={page} route={routeKey} navigate={navigate} />
          {/* 服务器升级了、这一页还没刷新时的常驻提示 */}
          <pageRefresh.UpgradeNotice />
          {superMode && !actor.localAdministrator && <adminWebForApp.superModeViews.Banner until={actor.superAdminUntil} />}
          {/* 今日、订单、客户、产品、归档：一直挂着，换页后筛选和归档页选的类型还在 */}
          <RecordPages
            page={page}
            routeKey={routeKey}
            auth={auth}
            financeOnly={financeOnly}
            canCreate={canCreate}
            title={pageTitle(page)}
            notify={notify}
          />
          <ShellPage {...{ auth, actor, page, routeKey, finance, notice }} />
        </main>
      </div>
      <MobileTabBar page={page} financeOnly={financeOnly} navigate={navigate} />
      <Suspense fallback={null}>
        <GlobalAssistant />
      </Suspense>
      {palette && !financeOnly && <CommandPalette canEdit={canCreate} close={() => setPalette(false)} />}
    </div>
  );
}

function ShellPage({ auth, notice, ...pageProps }: Omit<Parameters<typeof CurrentPage>[0], 'pending'> & {
  auth: AuthState;
  notice: ReturnType<typeof useNotice>['notice'];
}) {
  const { page } = pageProps;
  const recordPage = isRecordPage(page);
  return (
    <ErrorBoundary key={page}>
      <Suspense fallback={<p role="status">正在打开页面…</p>}>
        {!recordPage && !ownHeading(page) && <PageHeading title={pageTitle(page)} />}
        {notice && <Toast notice={notice} />}

        <CurrentPage {...pageProps} pending={auth.pendingRequests || 0} />
        <footer>
          宁波甬勒包装制品有限公司 · 管理系统
          <FilingLine filing={auth.filing} />
          <span>v{APP_VERSION}</span>
        </footer>
      </Suspense>
    </ErrorBoundary>
  );
}

/** 底部提示的图标：办完的对勾，没办成的感叹号，提醒的 i（不是办成了） */
const toastIcons = { done: Check, error: AlertCircle, info: Info };
/** 底部提示：办完的绿色对勾，没办成的红色感叹号，提醒不带对勾 */
function Toast({ notice }: { notice: Notice }) {
  const failed = notice.tone === 'error',
    Icon = toastIcons[notice.tone];
  return (
    <div className={'toast' + (failed ? ' toast-error' : '')} role={failed ? 'alert' : 'status'}>
      <Icon size={18} />
      {notice.message}
    </div>
  );
}

/** 不常挂着的那些页面：按需加载，换页就卸掉。 */
function CurrentPage({
  page,
  routeKey,
  finance,
  actor,
  pending,
}: {
  page: Page;
  routeKey: string;
  finance: boolean;
  actor: NonNullable<AuthState['actor']>;
  /** 待处理的账号申请 */
  pending: number;
}) {
  if (page === 'ai-settings') return <AiSettingsHub actor={actor} />;
  if (page === 'ai-import') return <OrderImportPage />;
  if (page === 'inbox') return <InboxPage />;
  if (page === 'accounts')
    return <AccountManagement selfId={actor.id} isAdmin={superAdminAccount(actor)} pending={pending} />;
  if (isFinancePage(page))
    return finance ? (
      <FinancePages page={page} />
    ) : (
      <FormMessage>当前账号没有财务权限。需要的话请找管理员在“账号管理”里调整。</FormMessage>
    );
  if (page === 'suppliers' || page === 'purchases' || page === 'warehouse')
    return <OperationsPage key={page + routeKey} mode={page} />;
  if (page === 'production') return <FlowPage key={page + routeKey} mode="task" />;
  if (page === 'guide') return <systemWebForApp.GuidePage />;
  return null;
}
