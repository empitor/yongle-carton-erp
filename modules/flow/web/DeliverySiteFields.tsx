import { fieldRegistry } from '../../core/shared/index.js';
import { deliverySites } from '../shared/delivery-plan.js';
import { salesSharedForFlow, type CustomerSite } from '../../sales/shared/index.js';
import { FormField } from '../../core/web/index';

const shownKeys = ['contact', 'phone', 'address'] as const;
const shownLabel = (key: (typeof shownKeys)[number]) => fieldRegistry.label(key, { record: 'delivery' });
/** 没挂厂区的老单（deliverySites.kept）：收货信息是以前手填的，保存时照旧留着 */
const KEPT_HINT = '这张单的收货信息是以前手填的，没挂厂区，保存时照旧留着；选了厂区就按厂区带出。';
const KEPT_OPTION = '单上原有的（没挂厂区）';
/** 收货的三格只读：说清从哪来、去哪改；客户还没有厂区时说先去建 */
const siteHint = (hasSites: boolean) =>
  hasSites
    ? shownKeys.map(shownLabel).join('、') + '由所选厂区带出，要改请到客户档案里编辑厂区。'
    : '这个客户还没有厂区，先在客户档案里新增厂区。';

export default function DeliverySiteFields({ sites, siteId, kept, change, disabled, title }: {
  sites: readonly CustomerSite[];
  siteId: number | null;
  /** 没挂厂区的老单上原有的收货信息（deliverySites.kept）：没选厂区时照它显示，不显示默认厂区 */
  kept?: ReturnType<typeof deliverySites.kept>;
  change: (siteId: number) => void;
  disabled?: boolean;
  title?: string;
}) {
  const own = siteId === null ? kept : null;
  const selected = own ? undefined : siteId === null ? salesSharedForFlow.defaultCustomerSite(sites) : sites.find((s) => s.id === siteId);
  const info = own ?? deliverySites.snapshot(selected);
  const aria = (label: string) => title ? title + ' ' + label : label;
  const label = fieldRegistry.label('siteId');
  return (
    <>
      <FormField label={label} hint={own ? KEPT_HINT : siteHint(sites.length > 0)} span="full">
        <select aria-label={aria(label)} disabled={disabled || !sites.length} value={info.siteId ?? ''} onChange={(e) => change(Number(e.target.value))}>
          {!selected && <option value="">{own ? KEPT_OPTION : sites.length ? '请选择收货厂区' : '尚未登记厂区'}</option>}
          {sites.map((site) => <option key={site.id} value={site.id}>{site.name}{site.isDefault ? '（默认）' : ''}</option>)}
        </select>
      </FormField>
      {shownKeys.map((key) => (
        <FormField key={key} label={shownLabel(key)} span={key === 'address' ? 'full' : undefined}>
          {/* 由所选厂区带出、这里改不了：写成只读文字，不画成看着能填的输入框 */}
          <output className="wh-site-value" aria-label={aria(shownLabel(key))}>{info[key] || '—'}</output>
        </FormField>
      ))}
    </>
  );
}
