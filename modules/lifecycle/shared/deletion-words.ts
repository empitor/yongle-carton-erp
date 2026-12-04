type FieldNote = string | {
  before: string;
  table: string;
  kind?: string;
  after?: string;
  whenKind?: string;
} | ((direction?: 'in' | 'out' | 'both') => string);

/** 一类受影响记录的展示规则，由表主人提供。 */
export type DeletionTableDisplay = {
  label?: string;
  measure?: string;
  internal?: boolean;
  omitFromHeadline?: boolean;
  headlineRank?: number;
  alarming?: boolean;
  kindLabel?: (kind?: string) => string | undefined;
  summaryLabel?: (direction?: 'in' | 'out') => string;
  selectionLabel?: (kinds: readonly string[]) => string;
  fieldNotes?: Readonly<Record<string, FieldNote>>;
  deletedNote?: string;
  keptGroup?: { label: string; target: string; note: (targetName: string, count: number) => string };
  keptGroupHeader?: true;
  inventorySubject?: true;
  keptInventoryNote?: (subject: string) => string;
};

export type DeletionDisplay = {
  tables: Readonly<Record<string, DeletionTableDisplay>>;
  fieldNotes: Readonly<Record<string, FieldNote>>;
  recordNames: Readonly<Record<string, string>>;
  documentTable: string;
  documentKinds: readonly string[];
  documentOrder: readonly string[];
  draftStatus: string;
};

/** 删除确认以及清单使用同一份表名、量词和库存选项。 */
export function deletionWords(display: DeletionDisplay) {
  const deletesDocuments = (module: string) => display.documentKinds.includes(module);
  const keepStockScope = (module: string) => deletesDocuments(module) ? '只删单子' : '只删记录';
  const fieldNotes = new Map(Object.entries(display.fieldNotes));
  const ownNotes = new Map(Object.entries(display.tables)
    .map(([table, rule]) => [table, new Map(Object.entries(rule.fieldNotes ?? {}))]));
  return {
    deletesDocuments,
    keepStockScope,
    inventoryOptions(module: string) {
      return {
        recalculate: deletesDocuments(module)
          ? '库存一起改回（当这张单子没发生过）'
          : '库存一起改回（当连带删掉的单据没发生过）',
        preserve: '库存数量不动，' + keepStockScope(module),
      };
    },
    deletionTableLabel({ table, kind }: { table: string; kind?: string }) {
      const rule = display.tables[table];
      return rule?.kindLabel?.(kind) ?? rule?.label ?? '关联记录';
    },
    deletionMeasure: (table: string) => display.tables[table]?.measure ?? '张',
    deletionSelectionLabel: (table: string) => display.tables[table]?.selectionLabel,
    deletionDeletedNote: (table: string) => display.tables[table]?.deletedNote ?? '',
    deletionKeptGroup: (table: string) => display.tables[table]?.keptGroup,
    deletionKeepsGroupHeader: (table: string) => display.tables[table]?.keptGroupHeader === true,
    deletionInventorySubject: (table: string) => display.tables[table]?.inventorySubject === true,
    deletionKeptInventoryNote: (table: string, subject: string) =>
      display.tables[table]?.keptInventoryNote?.(subject) ?? '只解除关联',
    deletionFieldNote(field: string, row: { table: string; kind?: string; removedMovements?: 'in' | 'out' | 'both' },
      targetName: (table: string, kind?: string) => string,
    ) {
      const local = ownNotes.get(row.table)?.get(field);
      const applies = typeof local !== 'object' || !local.whenKind || local.whenKind === row.kind;
      const note = (applies && local) || fieldNotes.get(field);
      if (typeof note === 'string') return note;
      if (typeof note === 'function') return note(row.removedMovements);
      return note && note.before + targetName(note.table, note.kind) + (note.after ?? '');
    },
  };
}
