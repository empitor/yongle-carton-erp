import { pageRegistry } from '../../core/shared/index.js';

const { posInt, text, isoDate, oneOf, readDatePreset } = pageRegistry.params;
const dashboardViews = ['todo', 'overview'] as const;

const readDashboard = (p: URLSearchParams) => ({
  view: oneOf(dashboardViews)(p.get('view')),
  range: readDatePreset(p.get('range')),
  start: isoDate(p.get('start')),
  end: isoDate(p.get('end')),
  customerId: posInt(p.get('customerId')),
  q: text(p.get('q')),
});

declare global {
  interface ErpPageParamRegistry {
    dashboard: ReturnType<typeof readDashboard>;
  }
}

pageRegistry.register({
  dashboard: { title: '今日', group: '工作台', rank: 10, read: readDashboard },
});
