// 收件箱条目和附件的当前完整结构。
import { registries, schemaTools } from '../../core/server/index.js';
import { inboxOrderColumns, inboxOrderIndex } from './upgrade-orders.js';

const { isSha256 } = schemaTools;

const inboxItemsSql = `
-- 收件箱条目。附件的四列（文件名、类型、大小、摘要）要么都有要么都没有；处理人和处理时间一起记。
-- 状态和转成了什么（converted_kind）故意不联动：允许“已转单据但没记是哪种”这类组合。同来源同消息只一条。
-- pending、ignored 收到 180 天后由每日清理删掉，converted 留着。
-- converted_ref 是转进去的识别工作区编号（工作区在配置库，没有外键）；order_id、order_number 是从这条直接新建的订单，
-- 故意不加外键：收件箱在订单下层，订单编号不复用，删了读时按永久删除显示。有订单的一定是已处理
CREATE TABLE inbox_items(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT NOT NULL CHECK(channel IN ('manual','wecom_bot','feishu_bot','dingtalk_bot')),
  external_id TEXT NOT NULL,
  sender_id TEXT NOT NULL DEFAULT '',
  sender_name TEXT NOT NULL DEFAULT '',
  conversation TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL CHECK(kind IN ('text','image','file','voice','video','other')),
  text TEXT NOT NULL DEFAULT '',
  file_name TEXT,
  file_mime TEXT,
  file_size INTEGER CHECK(file_size IS NULL OR file_size>=0),
  file_sha256 TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','converted','ignored')),
  converted_kind TEXT CHECK(converted_kind IS NULL OR converted_kind IN ('order','arrival')),
  converted_ref TEXT,
  handled_by TEXT,
  handled_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
  received_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  ${inboxOrderColumns},
  UNIQUE(channel,external_id),
  CHECK((file_sha256 IS NULL)=(file_name IS NULL) AND (file_sha256 IS NULL)=(file_mime IS NULL) AND (file_sha256 IS NULL)=(file_size IS NULL)),
  CHECK((handled_by IS NULL)=(handled_at IS NULL))
) STRICT;
CREATE INDEX inbox_status_received ON inbox_items(status,received_at);
${inboxOrderIndex}

`;

const inboxFilesSql = `
-- 收件箱附件，按 SHA-256 存一份
CREATE TABLE inbox_files(
  sha256 TEXT PRIMARY KEY CHECK(${isSha256('sha256')}),
  size INTEGER NOT NULL CHECK(size>=0),
  content BLOB NOT NULL,
  CHECK(length(content)=size)
) STRICT;
`;

registries.schemaDefinitions.register('收件箱', {
  group: 'inbox',
  tables: {
    inbox_items: { sql: inboxItemsSql, create: (db) => db.exec(inboxItemsSql) },
    inbox_files: { sql: inboxFilesSql, create: (db) => db.exec(inboxFilesSql) },
  },
});
