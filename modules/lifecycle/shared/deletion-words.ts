/** 一类受影响记录的展示规则，由表主人提供。 */
export type DeletionTableDisplay = {
  label?: string;
  measure?: string;
  internal?: boolean;
  omitFromHeadline?: boolean;
  alarming?: boolean;
  kindLabel?: (kind?: string) => string | undefined;
  summaryLabel?: (direction?: 'in' | 'out') => string;
  selectionLabel?: (kinds: readonly string[]) => string;
};

export type DeletionDisplay = {
  tables: Readonly<Record<string, DeletionTableDisplay>>;
  recordNames: Readonly<Record<string, string>>;
  documentTable: string;
  documentKinds: readonly string[];
  headlineOrder: readonly string[];
  documentOrder: readonly string[];
  draftStatus: string;
};

/** 删除确认以及清单使用同一份表名、量词和库存选项。 */
export function deletionWords(display: DeletionDisplay) {
  const deletesDocuments = (module: string) => display.documentKinds.includes(module);
  const keepStockScope = (module: string) => deletesDocuments(module) ? '只删单子' : '只删记录';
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
  };
}
