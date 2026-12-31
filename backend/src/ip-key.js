import { isIP } from 'node:net';

// Group IPv6 clients by network so rotating interface addresses cannot bypass limits.
export function networkKey(ip = '') {
  const version = isIP(ip);
  if (version !== 6) return ip || 'unknown';
  const canonical = new URL('http://[' + ip + ']').hostname.slice(1, -1);
  const [left, right] = canonical.split('::');
  const a = left ? left.split(':') : [];
  const b = right ? right.split(':') : [];
  const words = right === undefined ? a : [...a, ...Array(8 - a.length - b.length).fill('0'), ...b];
  const n = words.map(word => parseInt(word, 16));
  if (n.slice(0, 5).every(x => x === 0) && n[5] === 65535)
    return [n[6] >> 8, n[6] & 255, n[7] >> 8, n[7] & 255].join('.');
  return n.slice(0, 3).map(x => x.toString(16)).concat((n[3] >> 8).toString(16)).join(':') + '::/56';
}
