import { config } from '../backend/src/config.js';

const origin = new URL(config.origin);
const loopback = /^(localhost|127\.|\[::1\]$|0\.0\.0\.0$)/i.test(origin.hostname);
if (config.environment === 'production' || origin.protocol !== 'http:' || origin.port !== '5173' || loopback) {
  console.error('For LAN development, set APP_ORIGIN in backend/.env to http://YOUR_PC_IPV4:5173 using your Wi-Fi IPv4 address.');
  process.exit(1);
}
console.log('LAN development origin:', origin.origin);
console.log('Open this exact address on devices connected to your trusted local network.');
