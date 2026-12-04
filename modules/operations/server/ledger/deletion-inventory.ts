import type { DeletionRow } from '../../../core/server/index.js';
import { quantityString } from '../../../core/shared/index.js';
import { lifecycleRegistry } from '../../../lifecycle/server/index.js';

const directions = (rows: readonly DeletionRow[]) => ({
  in: rows.filter((m) => Number(m.delta_units) >= 0).length,
  out: rows.filter((m) => Number(m.delta_units) < 0).length,
});

lifecycleRegistry.registerInventoryDeletion({
  digest: (read) =>
    read('stock_movements').map(({ id, delta_units, before_units, after_units }) => [id, delta_units, before_units, after_units]),
  figures({ table, selected, deletions, updates, graph }) {
    const deletedItems = graph.ids('stock_items');
    const moves = deletions.filter((d) => d.table === 'stock_movements').map((d) => d.row);
    const patched = updates.filter((u) => u.table === 'stock_movements');
    const own = moves.filter((m) => deletedItems.has(m.item_id));
    const choice = graph.policy === 'preserve'
      ? patched.filter((u) => Object.hasOwn(u.value, 'source_kind')).map((u) => u.row)
      : moves.filter((m) => !deletedItems.has(m.item_id));
    const kept = patched.filter((u) => !Object.hasOwn(u.value, 'source_kind'));
    const deletedStock = deletions.filter((d) => d.table === 'stock_items').map((d) => d.row);
    const balances = new Map<number, number>();
    if (deletedStock.length)
      for (const m of graph.rows('stock_movements'))
        if (deletedItems.has(m.item_id)) {
          const itemId = Number(m.item_id);
          balances.set(itemId, (balances.get(itemId) || 0) + Number(m.delta_units));
        }
    const chosen = new Set(table === 'stock_items' ? selected : []);
    return {
      subjectKinds: [...new Set(deletedStock.filter((item) => chosen.has(Number(item.id))).map((item) => String(item.kind ?? '')))],
      stockLeft: deletedStock.flatMap((item) => {
        const left = balances.get(Number(item.id)) || 0;
        return left > 0
          ? [{ name: String(item.name ?? ''), kind: String(item.kind ?? ''), quantity: quantityString(left), unit: String(item.unit ?? '') }]
          : [];
      }),
      own: own.length,
      ownDirections: directions(own),
      ownItems: new Set(own.map((m) => Number(m.item_id))).size,
      ownItemKinds: [...new Set(own.map((m) => String(graph.byId('stock_items').get(m.item_id)?.kind ?? '')))],
      choice: choice.length,
      choiceDirections: directions(choice),
      choiceSources: choice.map(({ source_kind, source_id }) => ({ kind: String(source_kind), id: Number(source_id) })),
      kept: kept.length,
      keptDirections: directions(kept.map((u) => u.row)),
    };
  },
});
