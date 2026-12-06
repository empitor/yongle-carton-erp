import { useBusinessRevision, useLoad } from './data-hooks';

/** 关联单据的读法：用的一方从自己的插槽给（没装上是 undefined，当作没有关联单据） */
export type RelatedReader<E extends string, D> = {
  /** 这类记录有没有关联单据可读 */
  supports(entity: string): entity is E;
  read(entity: E, id: number): Promise<D>;
};

export const relatedKey = (entity: string, id: unknown) => entity + '/' + String(id);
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
export function useRelatedRecord<E extends string, D>(
  related: RelatedReader<E, D> | undefined,
  entity: string,
  row: { id: number; version: number },
  enabled = true,
) {
  const [revision] = useBusinessRevision();
  const kind = enabled && related?.supports(entity) ? entity : null;
  const read = useLoad(
    kind && relatedKey(kind, row.id),
    () => kind && related ? related.read(kind, row.id) : Promise.resolve(null),
    row.version + ':' + revision,
  );
  return currentRelated(read, kind !== null);
}
