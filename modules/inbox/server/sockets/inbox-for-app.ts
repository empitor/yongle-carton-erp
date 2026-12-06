/**
 * 插座 inboxForApp：收件箱交给装配的（服务端；页面那边的叫 inboxWebForApp，在 web/sockets/）。收件箱的地址、三家机器人的设置库和连接、
 * 每日清理旧收件。实现（server/index.ts）标注这个类型；验收测试在 modules/inbox/tests/sockets/。
 *
 * Own 是收件箱自己的两样：机器人设置库（botSettings，close() 关库、credentialWarning() 是部署时密钥保护的提醒）和
 * 机器人连接（bots，start()、stop()，views() 给助手看连接状态）。插座文件不引本模块的实现，类型写成类型参数，由实现标注时填上。
 */
import type { RequestAuth, Store, route } from '../../../core/server/index.js';
import type { InboxAccounts, InboxImportLinks, InboxImportUpload, InboxOrderTarget } from './inbox-needs.js';

/** 挂地址的路由（基础的 route 往里写的那种） */
type Router = Parameters<typeof route>[0];

/**
 * 收件箱的地址要装配给的（收件箱不引识别导入、订单、账号模块）：records 是导入记录的读法、accounts 是账号的读法（处理人的编号换成名字），
 * 必须给；上传（转入 AI 导入）、机器人、订单的新建没给时，对应的地址回 503
 */
export type InboxRouterDeps<Bots> = {
  records: InboxImportLinks;
  accounts: InboxAccounts;
  auth?: RequestAuth;
  imports?: InboxImportUpload;
  bots?: Bots;
  orders?: InboxOrderTarget;
};

export type InboxForApp<Own extends { botSettings: unknown; bots: unknown }> = {
  /** 收件箱的地址，挂在 /api/inbox 下 */
  router: (store: Store, deps: InboxRouterDeps<Own['bots']>) => Router;
  bots: {
    /** 机器人设置库的默认位置：配置目录下 bots/bots.sqlite（和 AI 密钥一样放在业务库之外） */
    defaultSettingsPath: () => string;
    /** 打开机器人设置库 */
    openSettings: (file: string) => Own['botSettings'];
    /** 按设置建三家机器人的连接：收进来的消息、文件写进收件箱；start() 才开始连 */
    connect: (store: Store, settings: Own['botSettings']) => Own['bots'];
  };
  /** 清掉过了保留天数、没转成单据的收件，回清了几条 */
  purgeOld: (store: Store) => number;
};
