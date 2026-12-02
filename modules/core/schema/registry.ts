import type { DatabaseSync } from 'node:sqlite';
import { AppError } from '../server/http/errors.js';
import type { ModuleName } from '../server/records/kinds/module-names.js';
import type { UpgradeStep } from './steps.js';

type SeedReader = (db: DatabaseSync) => Record<string, unknown>[];
type SeedDefinition = {
  insert(db: DatabaseSync): void;
  read: Readonly<Record<string, SeedReader>>;
};
type TableDefinition = {
  sql: string;
  create(db: DatabaseSync): void;
};
type SchemaDefinition = {
  group?: string;
  tables?: Readonly<Record<string, TableDefinition>>;
  seeds?: SeedDefinition;
  steps?: readonly UpgradeStep[];
};
type TableGroup = {
  name: string;
  owner: ModuleName;
  tables: Readonly<Record<string, Readonly<TableDefinition>>>;
  seeds?: SeedDefinition;
};
const tables = new Map<string, { owner: ModuleName; sql: string }>();
const steps = new Map<number, { owner: ModuleName; step: UpgradeStep }>();
const groups = new Map<string, TableGroup>();
let orderedGroups: readonly TableGroup[] | undefined;
// SQLite 的标识符仅在 ASCII 范围内不区分大小写。
const tableKey = (name: string) => name.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

function checkSeedTables(owner: ModuleName, names: readonly string[], tablesInGroup: ReadonlyMap<string, TableDefinition>) {
  const seeded = names.map(tableKey);
  if (!seeded.length || new Set(seeded).size !== seeded.length)
    throw new AppError(`${owner}的预置数据缺少表名或表名重复。`, 500);
  for (const name of seeded) {
    if (!tablesInGroup.has(name)) throw new AppError(`预置数据的表“${name}”未在本组登记。`, 500);
  }
}

function checkedTables(owner: ModuleName, definition: SchemaDefinition) {
  const { group, seeds } = definition;
  const entered = Object.entries(definition.tables ?? {});
  if ((entered.length || seeds) && !group) throw new AppError(`${owner}的建表语句或预置数据缺少分组。`, 500);
  if (group && (!entered.length || groups.has(group) || orderedGroups))
    throw new AppError(`建表分组“${group}”没有表、已经登记或建表顺序已确定。`, 500);
  const result = new Map<string, TableDefinition>();
  for (const [name, table] of entered) {
    const key = tableKey(name);
    const first = tables.get(key);
    if (first || result.has(key)) throw new AppError(`表“${name}”已由${first?.owner ?? owner}登记。`, 500);
    result.set(key, table);
  }
  if (seeds) checkSeedTables(owner, Object.keys(seeds.read), result);
  return result;
}

function checkedSteps(owner: ModuleName, entries: readonly UpgradeStep[]) {
  const result = new Map<number, UpgradeStep>();
  for (const step of entries) {
    const first = steps.get(step.version);
    if (first || result.has(step.version))
      throw new AppError(`第 ${step.version} 版升级步骤已由${first?.owner ?? owner}登记。`, 500);
    result.set(step.version, Object.freeze({ ...step }));
  }
  return result;
}

function requiredGroup(name: string) {
  const group = groups.get(name);
  if (!group) throw new AppError(`建表分组“${name}”未登记。`, 500);
  return group;
}

function frozenTables(tables: SchemaDefinition['tables']) {
  return Object.freeze(Object.fromEntries(
    Object.entries(tables ?? {}).map(([name, table]) => [name, Object.freeze({ ...table })]),
  ));
}

export const schemaDefinitions = {
  register(owner: ModuleName, definition: SchemaDefinition): void {
    const newTables = checkedTables(owner, definition);
    const newSteps = checkedSteps(owner, definition.steps ?? []);
    for (const [name, table] of newTables) tables.set(name, { owner, sql: table.sql });
    for (const [version, step] of newSteps) steps.set(version, { owner, step });
    const { group, seeds } = definition;
    if (group) groups.set(group, Object.freeze({
      name: group,
      owner,
      tables: frozenTables(definition.tables),
      seeds: seeds && Object.freeze({ insert: seeds.insert, read: Object.freeze({ ...seeds.read }) }),
    }));
  },
  table(name: string): string {
    const entry = tables.get(tableKey(name));
    if (!entry) throw new AppError(`表“${name}”的建表语句未登记。`, 500);
    return entry.sql;
  },
  step(version: number): UpgradeStep {
    const entry = steps.get(version);
    if (!entry) throw new AppError(`第 ${version} 版升级步骤未登记。`, 500);
    return entry.step;
  },
  registeredSteps() {
    return [...steps.values()];
  },
  setOrder(order: readonly string[]) {
    if (orderedGroups || new Set(order).size !== order.length)
      throw new AppError('建表顺序已经登记或含重复分组。', 500);
    const ordered = order.map(requiredGroup);
    for (const name of groups.keys()) {
      if (!order.includes(name)) throw new AppError(`建表分组“${name}”未列入建表顺序。`, 500);
    }
    orderedGroups = Object.freeze(ordered);
  },
  groups() {
    if (!orderedGroups) throw new AppError('建表顺序未完整登记。', 500);
    return orderedGroups;
  },
  seedReaders() {
    return [...groups.values()].flatMap((group) => Object.entries(group.seeds?.read ?? {}));
  },
};
