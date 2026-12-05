// 从域名访问的入口（替身 Caddy）：界面实测的隔离实例和服务器上一样开部署模式（server.mts），浏览器连这个本机端口，
// 这里照 scripts/linux/Caddyfile.example 把请求转给部署模式的代理入口：Host 换成虚构域名，带上访客地址
// X-ERP-Client-IP（Caddy 另外默认带 X-Forwarded-For、X-Forwarded-Proto、X-Forwarded-Host）。
// 浏览器在 http://127.0.0.1 上，真用户在 https://域名 上：本页发出的请求来源（Origin）照真的那样换成 https://域名，
// 别处来的来源原样转（照旧被拒）。回答原样转回，含 __Host- 前缀、Secure 的登录 Cookie（Chrome 认 127.0.0.1 是安全的来源）。
import { createServer, request } from 'node:http';

export const DOMAIN_HOST = 'erp.example.invalid';
/** 虚构访客地址（203.0.113.0/24 是文档专用网段） */
export const VISITOR_IP = '203.0.113.9';

/** 转给部署模式代理入口 proxyPort 的入口，还没监听 */
export function domainEntrance(proxyPort: number) {
  return createServer((req, res) => {
    const headers = {
      ...req.headers,
      host: DOMAIN_HOST,
      'x-erp-client-ip': VISITOR_IP,
      'x-forwarded-for': VISITOR_IP,
      'x-forwarded-proto': 'https',
      'x-forwarded-host': DOMAIN_HOST,
      ...(req.headers.origin === 'http://' + req.headers.host ? { origin: 'https://' + DOMAIN_HOST } : {}),
    };
    const upstream = request({ host: '127.0.0.1', port: proxyPort, method: req.method, path: req.url, headers }, (reply) => {
      res.writeHead(reply.statusCode ?? 502, reply.rawHeaders);
      reply.pipe(res);
    });
    upstream.on('error', () => res.destroy());
    // 浏览器先断开（比如关掉页面时助手还在边算边推），上游的请求一起断
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  });
}
