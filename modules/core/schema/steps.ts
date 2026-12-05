import type { DatabaseSync } from 'node:sqlite';
import { schemaDefinitions } from './registry.js';

/** 一段升级：把结构从第 version-1 版带到第 version 版 */
export type UpgradeStep = {
  version: number;
  /** 写进版本记录的名字，说清这一步做了什么 */
  name: string;
  /** 在升级的总事务里执行，外键检查已经关掉；只用 SQL 改结构、搬数据 */
  up(db: DatabaseSync): void;
};

/**
 * 第 20 版（0.9.0 基线）之后的升级步骤，版本号从 21 起连续。
 *
 * 0.9.0 发布之前改结构，直接改 各模块的 schema/ 里的建表语句，不写步骤（库还没发布过）。
 * 发布以后每次改结构：在表主人模块的 schema/ 登记这一步（registries.schemaDefinitions.register(主人, { steps })），
 * 同时把那里的建表语句改成改完以后的完整结构；再在下面 upgradeSteps 末尾加入这个编号，把 version.ts 的 SCHEMA_LATEST 加一。
 * modules/core/tests/schema-evolution.test.ts 会核对“空库新建”和“从第 20 版一路升级上来”的结构完全一样。
 * 每一步还要带一份升级前后的小数据样例：tests/fixtures/upgrade-samples/v<版本号>.json，
 * 写 before（升级前写进库的行）和 after（这一步跑完应有的行，只写要核对的列），写法见 modules/core/tests/upgrade-step-samples.test.ts 开头；
 * 那条测试会真跑这一步并比对，没有样例会失败。
 *
 * 写步骤的规矩：
 * - 一步只做一件事，只用 SQL，不引用业务模块；确实要用业务算法修数据的，由表的主人模块登记实现，步骤里只调登记的函数。
 * - 已发布的步骤不许改，编号不许复用。
 *   例外只有一次：第 24、25 步在模块修复（2026-12）时换过写法，为了让每张表只由主人写——第 24 步订单状态操作的重试结果
 *   改由基础的 migrateStoredRequestResults（request-results.ts）把 operation_requests 的结果放进事务内临时表交给销售改、再写回；
 *   第 25 步单据流转和销售用事务内临时表交接待回填的送货单和新厂区编号（modules/flow/schema/upgrade-sites.ts、
 *   modules/sales/schema/upgrade-sites.ts）。换写法前后逐句对照了执行的 SQL，并用五份升级样例整库比对，结果完全一样。
 *   以后不照这个先例改已发布的步骤。
 * - 加列用 ALTER TABLE … ADD COLUMN，并在 各模块的 schema/ 的建表语句里把这一列加在“最后一个列定义之后、表约束之前”
 *   （SQLite 就是把新列拼在这个位置，两边一样结构比较才能通过）。新增 NOT NULL 列必须带 DEFAULT。
 * - 重建表按 SQLite 官方的做法：建新表、复制数据、删旧表、改名、重建索引。外键检查由执行器关掉，提交前统一查一遍。
 *   DROP TABLE 会删掉旧表在 sqlite_sequence 里“用过的最大编号”，表名不变的，执行器提交前按升级前的计数补回去（只升不降）；
 *   自增表改了名（不管是不是顺带重建），执行器认不出新表就是旧表，步骤必须自己把旧名的计数写到新名上
 *   （UPDATE sqlite_sequence，新名还没有这一行就 INSERT），并在 modules/core/tests/schema-evolution.test.ts 的 autoIncrementTableChanges 登记，
 *   删掉自增表也在那里登记。那边的“从第 20 版快照升级”测试会核对每张自增表的计数都没有回头。
 * - 步骤里不能 VACUUM，不能改 page_size、auto_vacuum（事务里做不了）；回填数据不能依赖当前时间。
 * - 新表照常登记表的主人、删除和初始化规则。
 * - 表一律建成 STRICT（列类型只能是 INTEGER、REAL、TEXT、BLOB）。状态、种类这类固定取值的列加枚举 CHECK，
 *   业务日期、会计期间、JSON 列用 modules/core/schema/checks.ts 里的片段；会随功能增加的列（审计的来源和动作、防重复提交的种类这些）不列枚举。
 *   枚举在建表里写死，所属模块里要有同一份常量，并登记到 tests/checks/schema-constraints.test.ts（那边逐个比对）。
 * - SQLite 的 CHECK 不能单独改：给枚举加一个值、放宽或收紧一条约束，都要重建那张表（见上面“重建表”）。
 */

const registeredStep = (version: number): UpgradeStep => ({
  version,
  get name() { return schemaDefinitions.step(version).name; },
  up: (db) => schemaDefinitions.step(version).up(db),
});

const V21 = 21, V23 = 23, V24 = 24, V25 = 25, V26 = 26, V27 = 27, V28 = 28, V29 = 29, V30 = 30, V31 = 31, V32 = 32, V33 = 33;
export const upgradeSteps: readonly UpgradeStep[] = [
  registeredStep(V21),
  {
    version: 22,
    name: '归档标记、永久删除墓碑的记录种类不再写死',
    // 两张表的 entity 原来列死了 10 种记录（客户、产品……四种单据），以后加能归档的记录要重建表；
    // 改成只要求不为空，能记哪些种类由各模块登记、写入前核对（modules/core/server/records/kinds/record-kinds.ts）。
    // 两张都按官方做法重建，每一行连 rowid 原样搬过去；除了主键没有别的索引。
    // 两张表都不是自增表，没有别的表用外键引用它们，也没有触发器、视图用到它们
    up: (db) => {
      db.exec(`CREATE TABLE record_lifecycle_rebuilt(entity TEXT NOT NULL CHECK(length(entity)>0),
          record_id INTEGER NOT NULL CHECK(record_id>0),
          archived_at TEXT NOT NULL,
          actor_id TEXT NOT NULL,
          PRIMARY KEY(entity,record_id)) STRICT;
    INSERT INTO record_lifecycle_rebuilt(rowid,entity,record_id,archived_at,actor_id) SELECT rowid,entity,record_id,archived_at,actor_id FROM record_lifecycle;
    DROP TABLE record_lifecycle;
    ALTER TABLE record_lifecycle_rebuilt RENAME TO record_lifecycle;`);
      db.exec(`CREATE TABLE permanent_record_deletions_rebuilt(entity TEXT NOT NULL CHECK(length(entity)>0),
          record_id INTEGER NOT NULL CHECK(record_id>0),
          deleted_at TEXT NOT NULL,
          actor_id TEXT NOT NULL,
          label TEXT NOT NULL,
          PRIMARY KEY(entity,record_id)) STRICT;
    INSERT INTO permanent_record_deletions_rebuilt(rowid,entity,record_id,deleted_at,actor_id,label) SELECT rowid,entity,record_id,deleted_at,actor_id,label FROM permanent_record_deletions;
    DROP TABLE permanent_record_deletions;
    ALTER TABLE permanent_record_deletions_rebuilt RENAME TO permanent_record_deletions;`);
    },
  },
  registeredStep(V23),
  registeredStep(V24),
  registeredStep(V25),
  registeredStep(V26),
  registeredStep(V27),
  registeredStep(V28),
  registeredStep(V29),
  registeredStep(V30),
  registeredStep(V31),
  registeredStep(V32),
  registeredStep(V33),
];
