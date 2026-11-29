import type { NextSteps, RecordEntity } from '../../shared/business/index';
import { useBusinessRevision, useLoad } from '../ui/index';
import { readRelated } from '../recordkit/record-api';

/** 订单或采购单的关联单据（订单的带唛头、生产送货，采购单的带到货记录；用 'marks' in、'arrivals' in 分辨） */
export type RelatedData = Awaited<ReturnType<typeof readRelated<'orders' | 'purchases'>>>;
/** 订单、采购单详情要用的关联单据（生产任务、送货、采购、到货、库存），和“下一步”。 */
export type Related = { data: RelatedData | null; plan: NextSteps | null; error: string; canEdit: boolean };

export const relatedKey = (entity: RecordEntity, id: unknown) => entity + '/' + String(id);
/**
 * 当前这张单能用的关联单据（read 是 useLoad 的结果）：换了一张单还没读到（loading）时上一张的一律不用，
 * “下一步”不能拿上一张的单据算；读失败了不留旧数据。
 */
export function currentRelated<D>(read: { data: D | null; error: string; loading: boolean }, wanted: boolean) {
  if (!wanted || read.loading) return { data: null, error: '' };
  return { data: read.error ? null : read.data, error: read.error };
}

/**
 * 读关联单据：单据被生产、送货或确认改变后重读，读完之前留着这张单上一次读到的（单据版本和业务版本当 refresh）。
 * 能看这张单的账号都读（只读账号也看得到关联单据）。
 */
export function useRelatedData(entity: RecordEntity, row: { id: number; version: number }, enabled: boolean) {
  const [revision] = useBusinessRevision();
  // 只有订单、采购单有关联单据；别的不读（key 为 null，useLoad 不调读函数）。
  // hook 不能按条件调、读函数里 kind 类型上收不窄，所以读函数照样分两支：kind 为空那支走不到，只为不编一个假的单据种类
  const kind = enabled && (entity === 'orders' || entity === 'purchases') ? entity : null;
  const read = useLoad(
    kind && relatedKey(kind, row.id),
    () => (kind ? readRelated(kind, row.id) : Promise.resolve(null)),
    row.version + ':' + revision,
  );
  return currentRelated(read, kind !== null);
}
