import type { ReactNode } from 'react';

export function RecordScopeCheck({ checked, change }: { checked: boolean; change(checked: boolean): void }) {
  return (
    <label className="list-toolbar-check">
      <input type="checkbox" checked={checked} onChange={(event) => change(event.target.checked)} />
      连同已归档的一起看（全部记录）
    </label>
  );
}

export function RecordContextLinks({ children }: { children: ReactNode }) {
  return <ul className="record-links sales-context-links">{children}</ul>;
}

export function RecordContextKind({ children }: { children: ReactNode }) {
  return <span className="sales-context-kind">{children}</span>;
}

export function FixedValue({ children, label, as: Tag = 'span' }: { children: ReactNode; label: string; as?: 'span' | 'output' }) {
  return <Tag className="unit-fixed" aria-label={label}>{children}</Tag>;
}