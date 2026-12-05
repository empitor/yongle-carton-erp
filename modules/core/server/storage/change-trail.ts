import type { DatabaseSync } from 'node:sqlite';
import { AppError } from '../http/errors.js';
import type { ModuleName } from '../records/kinds/module-names.js';

/**
 * 连接上的改动记号：表主人登记一组记号名和装临时触发器的办法，业务库连接打开时（Store）全部装上。触发器在每次增删改时调
 * SQL 函数 change_trail(记号名, 键)，这条连接在内存里记下“键 → 递增号”；since 交出某个游标以后改过的键（去重，先后不定）。
 * 只看这条连接自己的写入，别的连接写的看不到（调用方自己看 data_version）；回滚了的改动照样记着，只会多记。
 * 临时触发器只用于试执行（records/rehearsal-tables.ts）和这里的改动记号。
 */
type Registration = { trails: readonly string[]; install(db: DatabaseSync): void };
/** 一个记号的记录：递增号和键一一对应、按递增号排好；同一个键会出现多次，记得多了合并成每个键只留最后一次 */
type Trail = { seqs: number[]; keys: string[]; limit: number };
/** 一条连接上的：最新的递增号（游标）、装上了的各记号的记录 */
type Connection = { cursor: number; trails: Map<string, Trail> };

/** 一个记号的记录至少攒到这么多条才合并 */
const MIN_TRAIL = 1024;
/** 触发器调的 SQL 函数名：各表主人的触发器 SQL 里照写 */
const TRAIL_FUNCTION = 'change_trail';

const registrations = new Map<ModuleName, Registration>();
const owners = new Map<string, ModuleName>();
const connections = new WeakMap<DatabaseSync, Connection>();

/** 只留每个键最后一次，先后不变；下次攒到合并后两倍再合并 */
function compact(trail: Trail) {
  const seen = new Set<string>(),
    seqs: number[] = [],
    keys: string[] = [];
  for (let i = trail.keys.length - 1; i >= 0; i--) {
    if (seen.has(trail.keys[i])) continue;
    seen.add(trail.keys[i]);
    seqs.push(trail.seqs[i]);
    keys.push(trail.keys[i]);
  }
  trail.seqs = seqs.reverse();
  trail.keys = keys.reverse();
  trail.limit = Math.max(MIN_TRAIL, 2 * keys.length);
}

/** 第一条递增号大于 cursor 的位置（递增号排好了，二分找） */
function firstAfter(seqs: readonly number[], cursor: number) {
  let low = 0,
    high = seqs.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (seqs[mid] > cursor) high = mid;
    else low = mid + 1;
  }
  return low;
}

/** 在这条连接上注册 change_trail、装上这几份登记的触发器；每条连接装一次（changeTrail.install 装全部已登记的） */
export function installTrail(db: DatabaseSync, list: Iterable<Registration>) {
  const connection: Connection = { cursor: 0, trails: new Map() };
  db.function(TRAIL_FUNCTION, (name, key) => {
    const trail = connection.trails.get(String(name));
    if (!trail) throw new AppError('改动记号 ' + String(name) + ' 没有登记或没装在这条连接上。', 500);
    trail.seqs.push(++connection.cursor);
    trail.keys.push(String(key));
    if (trail.keys.length > trail.limit) compact(trail);
    return null;
  });
  for (const registration of list) {
    for (const name of registration.trails) connection.trails.set(name, { seqs: [], keys: [], limit: MIN_TRAIL });
    registration.install(db);
  }
  connections.set(db, connection);
}

export const changeTrail = {
  register(owner: ModuleName, registration: Registration) {
    if (registrations.has(owner)) throw new AppError(owner + '已登记改动记号。', 500);
    for (const name of registration.trails) {
      const current = owners.get(name);
      if (current) throw new AppError('改动记号 ' + name + ' 已由' + current + '登记。', 500);
    }
    registrations.set(owner, registration);
    for (const name of registration.trails) owners.set(name, owner);
  },
  /** 业务库连接打开时装上全部已登记的；装上以后才登记的这条连接答不上 */
  install(db: DatabaseSync) {
    installTrail(db, registrations.values());
  },
  /** 这条连接现在的游标；没装记号是 null */
  cursor(db: DatabaseSync) {
    return connections.get(db)?.cursor ?? null;
  },
  /** 游标以后这个记号改过的键；这条连接没装上这个记号是 null */
  since(db: DatabaseSync, name: string, cursor: number): string[] | null {
    const trail = connections.get(db)?.trails.get(name);
    if (!trail) return null;
    return [...new Set(trail.keys.slice(firstAfter(trail.seqs, cursor)))];
  },
};
