import { rows } from '../../schema/rows.js';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { archivedIdsIn, many } from '../../../core/server/index.js';

const supplierOption = rows.suppliers.pick({ id: true, name: true });
const matchedName = supplierOption.pick({ name: true }).extend({ i: z.number() });

export function supplierNames<K extends number | string>(db: DatabaseSync, ids: readonly K[]): Map<K, string> {
  const names = new Map<K, string>();
  if (!ids.length) return names;
  const found = many(db, matchedName, 'SELECT j.key AS i,s.name FROM json_each(?) j JOIN suppliers s ON s.id=j.value', JSON.stringify(ids));
  for (const { i, name } of found) names.set(ids[i], name);
  return names;
}

export function supplierOptions(db: DatabaseSync) {
  return many(
    db, supplierOption,
    'SELECT id,name FROM suppliers WHERE id NOT IN (SELECT value FROM json_each(?)) ORDER BY id DESC',
    JSON.stringify([...archivedIdsIn(db, 'suppliers')]),
  );
}
