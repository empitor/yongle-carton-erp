// 只修剪显示尾零，不改变数值或舍入有效小数；数据库精度保持原样。
export function displayAmount(value: string) {
  // 负号单独处理：-0.50 的整数部分是 -0，BigInt 后就是 0，负号会丢。
  const negative = value.startsWith('-');
  const [integer, fraction = ''] = (negative ? value.slice(1) : value).split('.');
  const shown = fraction.replace(/0+$/, '');
  const zero = !/[1-9]/.test(integer + shown);
  return (
    (negative && !zero ? '-' : '') +
    BigInt(integer).toLocaleString('zh-CN') +
    '.' +
    shown.padEnd(2, '0')
  );
}

/**
 * 以分存的整数金额写成“1,234.50”（千分位、两位小数），不经过浮点乘除出尾差。
 * 不是整数的四舍五入到分；不是数（NaN、null）按 0。缺值要写“—”的由调用方先判断（modules/core/web/money.ts 的 yuan）。
 */
export function centsText(cents: number) {
  const n = Math.round(Number(cents) || 0),
    sign = n < 0 ? '-' : '',
    abs = Math.abs(n);
  return sign + Math.floor(abs / 100).toLocaleString('zh-CN') + '.' + String(abs % 100).padStart(2, '0');
}
