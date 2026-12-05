/**
 * 本机服务的身份：健康检查回的程序名、没设 PORT 时监听的端口。启动、停止、请求关卡都按这两个认。
 * 只有这一份：启停脚本（scripts/start-system.mjs、dev-system.mjs、runtime-control.mjs）用 Node 直接引这个 .ts 文件；
 * 服务器上单独运行的补丁脚本不引程序代码，端口另抄在 scripts/linux/patch-logic.mjs，由 tests/core/local-service.test.ts 核对一致。
 */
export const SERVICE_APP_NAME = 'carton-workshop-erp';
export const DEFAULT_PORT = 3001;
