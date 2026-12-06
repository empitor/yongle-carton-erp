import type { ComponentProps } from 'react';
import { Section, RecordKit } from '../../core/web/index';
import { deletionImpactView, type ImpactLine } from './deletion-impact';
import type { LifecycleParts } from './sockets/lifecycle-parts';

/**
 * 删除会一起处理哪些记录：人工删除窗和助手的删除确认卡片共用。plan 是删除预览（impact 清单和选了什么）。
 * 顶部一句按类别汇总；逐条列会删除的、保留只解除关联的；内部关联只说一共几条。怎么排版见 deletion-impact.ts。
 */
export default function DeletionImpact({ plan }: ComponentProps<LifecycleParts['DeletionImpact']>) {
  const view = deletionImpactView(plan);
  const item = (r: ImpactLine, i: number) => (
    <li key={i}>
      <RecordKit.RecordContextKind>{r.kind}</RecordKit.RecordContextKind>
      <span>{r.name}</span>
      {r.note && <small>{r.note}</small>}
    </li>
  );
  return (
    <>
      {view.summary && <p role="status">{view.summary}</p>}
      <Section title={'会删除 ' + view.deleted.length}>
        {view.deleted.length ? (
          <RecordKit.RecordContextLinks>{view.deleted.map(item)}</RecordKit.RecordContextLinks>
        ) : (
          <p className="sales-muted">—</p>
        )}
        {view.hidden > 0 && (
          <p className="sales-muted">另有 {view.hidden} 条系统内部的关联记录一起清理。</p>
        )}
      </Section>
      {view.kept.length > 0 && (
        <Section title={'保留，只解除关联 ' + view.kept.length}>
          <RecordKit.RecordContextLinks>{view.kept.map(item)}</RecordKit.RecordContextLinks>
        </Section>
      )}
    </>
  );
}
