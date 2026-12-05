// test-own-tables 的例外登记（判定在 test-own-tables.ts，拦什么见 test-own-tables.test.ts 开头）。
// 只收标准认的几类，按“文件 + 允许的表”登记：登记的文件里碰别的表照报；登记了却用不上的表报过期（过期即失败）。
// tables 里写 'customers' 放过这张表的读、写、建，写 '读 customers' 只放过读；SPLICED 放过表名拼进来、证明不了是哪张表的读写（'读 ' + SPLICED 只放过读）。

/** 表名位置是拼进来的、证明不了碰谁的表（形参类型是表名字面量联合的按表判，不算这种），在 tables 里用这个名字放过 */
export const SPLICED = '拼出来的表名';

/** 标准认的几类：基础的建表升级、快照、备份、SQL 入口测试；tests/ 下删除、初始化、维护、备份恢复、发布后核对整库的；直接测建表约束的 */
export type ExceptionKind = '建表升级' | '快照' | '备份恢复' | 'SQL 入口' | '整库核对' | '建表约束';
export type TestSqlException = { file: string; kind: ExceptionKind; tables: string[]; why: string };

const core = 'modules/core/tests/';
export const testSqlExceptions: TestSqlException[] = [
  { file: core + 'backup-create.test.ts', kind: '备份恢复', tables: ['auth_sessions'], why: '备份带不带会话：在原库写、在备份里读账号的会话表' },
  { file: core + 'schema-create.test.ts', kind: '建表升级', tables: ['建 products', '读 fin_accounts', '读 fin_settings', '读 fin_templates'], why: '建表后核对各模块的预置行（财务科目、模板、设置）和建表语句' },
  { file: core + 'schema-layout.test.ts', kind: '建表升级', tables: ['写 customers', 'flow_refs'], why: '建表结构自查：拿各模块的表试插入、建探针表' },
  { file: core + 'schema-refusals.test.ts', kind: '建表升级', tables: ['customers', '写 document_template_settings'], why: '建表约束拒绝坏数据：直接往各模块的表写坏行' },
  { file: core + 'schema-site-refs.test.ts', kind: '建表升级', tables: ['customers', '写 customer_sites', 'flow_refs', '写 ' + SPLICED], why: '厂区引用的建表约束和升级：直接写客户、厂区、单据关联表，按表名插样例行' },
  { file: core + 'schema-upgrade.test.ts', kind: '建表升级', tables: ['customers', 'orders', '读 flow_documents', '读 flow_refs', '写 ' + SPLICED], why: '升级步骤前后逐表核对各模块的数据，按表名往旧版本库插样例行' },
  { file: core + 'upgrade-step-samples.test.ts', kind: '建表升级', tables: ['写 customers', '读 document_export_order_batches', '读 flow_documents', SPLICED], why: '每个升级步骤带数据样例，从快照建库、按表名插样例、跑这一步、逐表比对' },
  { file: core + 'snapshots.test.ts', kind: '快照', tables: ['customers', '读 assistant_threads', '读 flow_documents', '读 orders'], why: '升级快照：旧版本快照里写数据，升级后读各模块的表核对' },
  {
    file: core + 'core-support-fixture.ts',
    kind: '整库核对',
    tables: ['读 ' + SPLICED],
    why: 'databaseSnapshot 按 sqlite_master 读整库每张表全部行，给“失败后整库不变”的测试比前后快照；业务库归基础，整库读只此一处',
  },
  { file: core + 'sql-read.test.ts', kind: 'SQL 入口', tables: ['customers', 'orders', 'products'], why: '测读写库入口 one、many、count、exists 本身，拿业务表当样例' },
  {
    file: 'tests/support/config-db-fixture.ts',
    kind: '建表升级',
    tables: ['读 ' + SPLICED],
    why: '配置库升级、备份、换回测试共用的准备：tableRows 按表名读虚构配置库（便签库）的全表核对升级前后',
  },
  { file: 'tests/core/backup-restore.test.ts', kind: '备份恢复', tables: ['customers', 'schema_migrations'], why: '备份恢复：恢复前后核对升级记录和业务表' },
  { file: 'tests/release/maintenance.test.ts', kind: '整库核对', tables: ['customers', 'schema_migrations'], why: '发布包的维护脚本跑完核对整库（升级记录、业务表）' },
  { file: 'tests/release/patch-and-package.test.ts', kind: '整库核对', tables: ['写 schema_migrations', '读 customers'], why: '打补丁、打包后核对整库（升级记录、业务表）' },
  { file: 'tests/support/schema-fixture.ts', kind: '建表约束', tables: ['customers', 'schema_migrations', '读 ' + SPLICED], why: '建表约束测试的准备代码：建库、按表名读全表、写约束样例行' },
  { file: 'tests/business/constraints-business.test.ts', kind: '建表约束', tables: ['写 customers', '写 mark_files', '写 product_marks', '写 products', '写 stock_items'], why: '直接写坏行测各业务表的 CHECK、唯一、外键约束' },
  { file: 'tests/business/delete-rules-schema.test.ts', kind: '建表约束', tables: ['写 purchases'], why: '给采购单加探针列，测删除规则对表结构的自查' },
  { file: 'tests/business/flow-planned-date-required.test.ts', kind: '建表约束', tables: ['写 flow_documents'], why: '直接写单据测“计划日期必填”的约束' },
  { file: 'tests/business/product-family.test.ts', kind: '建表约束', tables: ['products'], why: '直接写产品行测 CHECK、外键约束' },
  { file: 'tests/business/product-dimensions.test.ts', kind: '建表约束', tables: ['写 products'], why: '直接写产品行测尺寸的 CHECK 约束' },
  { file: 'tests/flows/delete-leaves-finance.test.ts', kind: '整库核对', tables: ['读 fin_source_observations', '读 ' + SPLICED], why: '删除业务记录后核对财务表还留着来源观察' },
  { file: 'tests/admin/business-reset.test.ts', kind: '整库核对', tables: [
      '读 business_audit', '读 customers', '读 fin_cash_accounts', '读 fin_events', '读 fin_settings_history',
      '读 inbox_files', '读 permanent_record_deletions', '读 sqlite_sequence',
    ], why: '初始化后核对整库：财务、客户、收件箱、审计、永久删除记录、自增序列' },
  { file: 'tests/business/database-maintenance.test.ts', kind: '整库核对', tables: ['写 flow_documents', '读 ' + SPLICED], why: '删除后按表名核对各模块的记录没了；写 flow_documents 是直接写坏单据测 CHECK 约束（只置空列会被库拒绝）' },
];
