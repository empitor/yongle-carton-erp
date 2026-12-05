// temp-dirs.mjs 里给 server.mts 用到的那部分的类型。
/** 建一个归这个进程的临时目录（名字带进程号，主人不在了下次启动时清） */
export function ownTempDir(kind: 'chrome' | 'server' | 'preview' | 'output', root?: string): string;
/** 删目录，删不掉留给下次启动时清；返回删掉没有 */
export function removeDir(path: string): boolean;
