// run.mjs、preview.mjs、样式比对起隔离实例（server.mts）和停它的办法。
// 停的时候不强行结束：Windows 上 kill 子进程就是强行结束，它关库、删临时目录的退出处理都不跑。
// 这里给子进程开 IPC 通道，停时断开通道，server.mts 收到断开照常退出、跑完退出处理。
// 父进程自己被强行结束时，Windows 会连带强行结束它起的子进程（libuv 把子进程放进随父进程关闭的作业对象），
// 留下的临时目录靠下次启动时 temp-dirs.mjs 的 sweepLeftovers 清。
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const TSX = import.meta.resolve('tsx');
const SERVER = fileURLToPath(new URL('./server.mts', import.meta.url));
/** 断开通道后等子进程自己退出的时间，过了才强行结束 */
const STOP_WAIT_MS = 10_000;

/** 起一个开着 IPC 通道的 node 子进程；stdio 写前三项（默认三个管道），第四项固定是通道 */
export function spawnLinked(args, { stdio = ['ignore', 'pipe', 'pipe'], ...options } = {}) {
  return spawn(process.execPath, args, { ...options, stdio: [...stdio, 'ipc'] });
}

/** 起隔离实例（server.mts）；preload 是另外要先加载的模块地址（样式比对用它定住服务端的钟） */
export const spawnServer = (options, preload = []) =>
  spawnLinked(['--import', TSX, ...preload.flatMap((url) => ['--import', url]), SERVER], options);

/**
 * 让子进程自己退出（断开通道，它照常跑退出时的清理），等它退完、输出读完；等 STOP_WAIT_MS 还不退才强行结束。
 * 等的是 exit 和输出管道关上，不等 close：本进程断开通道后 Node 不再发 close。
 */
export async function stopChild(child) {
  // 没人读的输出也放掉，不然管道读不到头、等不到关上
  const output = [child.stdout, child.stderr]
    .filter((stream) => stream && !stream.closed)
    .map((stream) => once(stream.resume(), 'close'));
  if (child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit');
    if (child.connected) child.disconnect();
    else child.kill();
    const timer = setTimeout(() => child.kill(), STOP_WAIT_MS);
    await exited;
    clearTimeout(timer);
  }
  await Promise.all(output);
}
