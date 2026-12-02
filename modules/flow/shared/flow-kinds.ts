import { flowDocHref } from './pages.js';
import { pageHref, pageParams } from '../../core/shared/index.js';

/** 四种单据：到货、生产任务、完工、送货 */
export const flowKinds = ['arrival', 'task', 'production', 'delivery'] as const;
export type FlowKind = (typeof flowKinds)[number];

/** 是不是四种单据之一（到货、生产任务、完工、送货） */
export const isFlowKind = (kind: unknown): kind is FlowKind => flowKinds.some((k) => k === kind);

export { flowDocHref };

/** 生产页的两个子视图（电脑左侧导航和手机顶部切换共用这一份） */
export const productionViews = [
  {
    id: 'task',
    label: '生产任务',
    href: pageHref('production'),
    active: (route: string) => pageParams('production', route).view !== 'production',
  },
  {
    id: 'production',
    label: '完工记录',
    href: pageHref('production', { view: 'production' }),
    active: (route: string) => pageParams('production', route).view === 'production',
  },
] as const;

/** 仓储页的四个子视图（电脑左侧导航和手机顶部切换共用这一份） */
export const warehouseViews = [
  {
    id: 'stock',
    label: '库存',
    href: pageHref('warehouse'),
    active: (route: string) => {
      const p = pageParams('warehouse', route);
      return !p.arrivals && !p.deliveries && !p.flow;
    },
  },
  {
    id: 'arrivals',
    label: '到货',
    href: pageHref('warehouse', { arrivals: true }),
    active: (route: string) => pageParams('warehouse', route).arrivals,
  },
  {
    id: 'deliveries',
    label: '送货',
    href: pageHref('warehouse', { deliveries: true, kind: 'finished' }),
    active: (route: string) => pageParams('warehouse', route).deliveries,
  },
  {
    id: 'flow',
    label: '流水',
    href: pageHref('warehouse', { flow: true }),
    active: (route: string) => pageParams('warehouse', route).flow,
  },
] as const;
