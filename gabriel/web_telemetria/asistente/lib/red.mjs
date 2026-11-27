// Red: direcciones del portátil, CORS y quién es «administrador» (el propio portátil).
import { networkInterfaces } from 'node:os';

/** ¿Es una IPv4 privada (10.x, 172.16–31.x, 192.168.x)? @param {string} ip */
export function esIpPrivada(ip) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some(x => !Number.isInteger(x) || x < 0 || x > 255)) return false;
  return p[0] === 10 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168);
}

/**
 * Direcciones IPv4 privadas del portátil (WiFi del móvil, cable, etc.).
 * @returns {{nombre:string, ip:string}[]}
 */
export function direccionesLocales() {
  const out = [];
  for (const [nombre, lista] of Object.entries(networkInterfaces())) {
    for (const d of lista || []) {
      if (d.family === 'IPv4' && !d.internal && esIpPrivada(d.address)) out.push({ nombre, ip: d.address });
    }
  }
  return out;
}

/**
 * Orígenes permitidos para CORS: la estación (192.168.4.1), localhost en cualquier
 * puerto, cualquier IP privada y «null» (la web abierta como archivo).
 * @param {string|undefined} origen
 */
export function origenPermitido(origen) {
  if (!origen) return false;
  if (origen === 'null') return true;
  let u;
  try { u = new URL(origen); } catch { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const h = u.hostname;
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || esIpPrivada(h) || h.endsWith('.local');
}

/** ¿La petición viene del propio portátil? @param {string|undefined} ip */
export function esLocal(ip) {
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}
