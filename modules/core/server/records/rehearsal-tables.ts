import type { DatabaseSync } from 'node:sqlite';
import { AppError } from '../http/errors.js';
import type { ModuleName } from './kinds/module-names.js';

type Observation =
  | { kind: 'record' | 'archive'; module: string; id: unknown }
  | { kind: 'quantity'; id: unknown; units: unknown };
type Project = (row: Record<string, unknown>) => Observation;
type Registration = {
  tables: Readonly<Record<string, Project>>;
  install(db: DatabaseSync): void;
};

const installs = new Map<ModuleName, Registration['install']>();
const tables = new Map<string, { owner: ModuleName; project: Project }>();

/** 各表主人登记临时观察操作，调用方在自己的回滚点内安装。 */
export const rehearsalTables = {
  register(owner: ModuleName, { tables: projections, install }: Registration) {
    if (installs.has(owner)) throw new AppError(owner + '已登记试执行观察操作。', 500);
    for (const table of Object.keys(projections)) {
      const current = tables.get(table);
      if (current) throw new AppError(table + '已由' + current.owner + '登记试执行观察。', 500);
    }
    installs.set(owner, install);
    for (const [table, project] of Object.entries(projections)) tables.set(table, { owner, project });
  },
  names: () => [...tables.keys()],
  install(db: DatabaseSync) {
    for (const install of installs.values()) install(db);
  },
  project(table: string, row: Record<string, unknown>): Observation {
    const entry = tables.get(table);
    if (!entry) throw new AppError(table + '未登记试执行观察规则。', 500);
    return entry.project(row);
  },
};
