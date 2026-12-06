import { isIP } from 'node:net';

/** isIP 的返回值；IPv6 一共 8 组，访客网段取前 4 组（/64） */
const IP_VERSION = { v6: 6 },
  IPV6_GROUPS = 8,
  NETWORK_GROUPS = 4;

/**
 * 限频和申请记录按访客网段算：IPv4 就是地址本身；IPv6 取前 64 位（写成 2001:db8:1:2::/64），
 * 一条宽带至少分到一个 /64，按单个地址算的话换个地址就绕过了。
 */
export function clientNetwork(ip: string) {
  if (isIP(ip) !== IP_VERSION.v6) return ip;
  const [head, tail] = new URL('http://[' + ip + ']').hostname.slice(1, -1).split('::');
  const left = head ? head.split(':') : [],
    right = tail ? tail.split(':') : [];
  const zeros = Array.from({ length: IPV6_GROUPS - left.length - right.length }, () => '0');
  const groups = tail === undefined ? left : [...left, ...zeros, ...right];
  return groups.slice(0, NETWORK_GROUPS).join(':') + '::/64';
}
