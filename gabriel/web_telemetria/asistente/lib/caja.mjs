// Protocolo de la caja del avión (firmware/ucaair_caja_avion/caja_avion/ucag.h, versión 2) y entrada del USB.
// Por el USB puede llegar:
//   · texto: líneas $TLM / $SEN / $SD de la estación de tierra (o del C3 de tierra), o
//   · binario: tramas de la caja tal cual, si en tierra hay un DX-LR02 con su adaptador USB-TTL.
// EntradaUSB acepta las dos cosas a la vez (no hace falta decir cuál es): las tramas binarias se convierten en
// las mismas líneas de texto. Es copia en JavaScript de UcagLector, ucagLineaTLM y ucagLineaSEN; la prueba
// capacidades.test.mjs usa tramas generadas por el código en C para que no se separen.

export const SYNC0 = 0xA7, SYNC1 = 0x3C, VERSION = 2, TIPO_DATOS = 1, TIPO_ESTADO = 2, MAX_CARGA = 64;
/** Campos de DATOS en el orden de la máscara: [nombre, bytes]. */
export const CAMPOS = [['pos', 8], ['alt_gps', 2], ['gs', 2], ['crs', 2], ['vz_gps', 2], ['gps_q', 3], ['hdg', 2], ['vpil', 2], ['alt_baro', 2], ['vz_baro', 2], ['act', 4], ['acel', 4], ['vbat', 2], ['ibat', 4], ['rc', 2]];
export const SENSORES_CAJA = ['imu', 'baro', 'gps', 'mag', 'ina', 'sd', 'pilas'];
const EST = ['no', 'ok', 'fallo', 'sin'];

/** CRC-16/CCITT-FALSE. */
export function crc16(d, ini = 0, fin = d.length, crc = 0xFFFF) {
  for (let k = ini; k < fin; k++) { crc ^= d[k] << 8; for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF; }
  return crc;
}

/** Lee la carga (sin sync, len ni CRC). @returns {{tipo:'datos'|'estado', ...}|null} */
export function leerCarga(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.length); let o = 0; const len = b.length;
  const u8 = () => (o + 1 <= len ? v.getUint8(o++) : NaN), i8 = () => (o + 1 <= len ? v.getInt8(o++) : NaN);
  const u16 = () => { const x = o + 2 <= len ? v.getUint16(o, true) : NaN; o += 2; return x; }, i16 = () => { const x = o + 2 <= len ? v.getInt16(o, true) : NaN; o += 2; return x; };
  const u32 = () => { const x = o + 4 <= len ? v.getUint32(o, true) : NaN; o += 4; return x; }, i32 = () => { const x = o + 4 <= len ? v.getInt32(o, true) : NaN; o += 4; return x; };
  if (u8() !== VERSION) return null;
  const tipo = u8(), seq = u16(), t_ms = u32();
  if (tipo === TIPO_DATOS) {
    const d = { tipo: 'datos', seq, t_ms, mascara: u16() }, hay = i => (d.mascara >> i) & 1;
    if (hay(0)) { d.lat_e7 = i32(); d.lon_e7 = i32(); }
    if (hay(1)) d.alt_gps_dm = i16();
    if (hay(2)) d.gs_cms = u16();
    if (hay(3)) d.crs_cdeg = u16();
    if (hay(4)) d.vz_gps_cms = i16();
    if (hay(5)) { d.hacc_dm = u8(); d.fix = u8(); d.sats = u8(); }
    if (hay(6)) d.hdg_ddeg = u16();
    if (hay(7)) d.vpil_mv = u16();
    if (hay(8)) d.alt_baro_dm = i16();
    if (hay(9)) d.vz_baro_cms = i16();
    if (hay(10)) { d.pitch_cdeg = i16(); d.roll_cdeg = i16(); }
    if (hay(11)) { d.nz_milli = i16(); d.ax_cms2 = i16(); }
    if (hay(12)) d.vbat_mv = u16();
    if (hay(13)) { d.ibat_ca = i16(); d.mah = u16(); }
    if (hay(14)) { d.thr = u8(); d.ele = i8(); }
    return o === len ? d : null;
  }
  if (tipo === TIPO_ESTADO) {
    const e = { tipo: 'estado', seq, t_ms, firmware: u16(), vpil_mv: u16(), fix: u8(), sats: u8(), s: {} };
    for (const k of SENSORES_CAJA) e.s[k] = { estado: EST[u8() & 3], edad_ds: u8(), errores: u8(), dir: u8() };
    return o === len ? e : null;
  }
  return null;
}

const f = (x, d) => x.toFixed(d);
/** Línea $TLM, idéntica a ucagLineaTLM. */
export function lineaTLM(d, rssi = '', snr = '') {
  const hay = i => (d.mascara >> i) & 1, F = Array(25).fill('');
  const fijo = hay(0) && !(d.lat_e7 === 0 && d.lon_e7 === 0) && (!hay(5) || d.fix >= 2);
  if (hay(8)) F[2] = f(d.alt_baro_dm / 10, 1); else if (hay(1) && fijo) F[2] = f(d.alt_gps_dm / 10, 1);
  if (hay(9)) F[3] = f(d.vz_baro_cms / 100, 2);
  if (hay(2)) F[4] = f(d.gs_cms / 100, 2);
  if (hay(3)) F[5] = f(d.crs_cdeg / 100, 1);
  if (fijo) { F[6] = f(d.lat_e7 / 1e7, 7); F[7] = f(d.lon_e7 / 1e7, 7); }
  if (hay(10)) { F[8] = f(d.pitch_cdeg / 100, 2); F[9] = f(d.roll_cdeg / 100, 2); }
  if (hay(11)) { F[10] = f(d.ax_cms2 / 100, 2); F[11] = f(d.nz_milli / 1000, 3); }
  if (hay(14)) { F[12] = String(d.thr); F[13] = String(d.ele); }
  if (hay(12)) F[14] = f(d.vbat_mv / 1000, 3);
  if (hay(5)) { F[15] = String(d.fix); F[16] = String(d.sats); }
  F[17] = String(rssi); F[18] = String(snr);
  if (hay(13)) { F[19] = f(d.ibat_ca / 100, 2); F[20] = String(d.mah); }
  if (hay(4)) F[21] = f(d.vz_gps_cms / 100, 2);
  if (hay(5) && d.hacc_dm !== 255) F[22] = f(d.hacc_dm / 10, 1);
  if (hay(6)) F[23] = f(d.hdg_ddeg / 10, 1);
  if (hay(7)) F[24] = f(d.vpil_mv / 1000, 2);
  return `$TLM,${d.seq},${d.t_ms},` + F.slice(2).join(',');
}
/** Línea $SEN, idéntica a ucagLineaSEN. */
export function lineaSEN(e) {
  let l = `$SEN,${e.seq},${e.t_ms},${e.firmware >> 8}.${e.firmware & 0xFF},${e.vpil_mv !== 0xFFFF ? f(e.vpil_mv / 1000, 2) : ''},${e.fix},${e.sats}`;
  for (const k of SENSORES_CAJA) { const s = e.s[k]; l += `,${k}=${s.estado}/${s.edad_ds !== 255 ? f(s.edad_ds / 10, 1) : ''}/${s.errores}/${s.dir ? s.dir.toString(16).toUpperCase().padStart(2, '0') : ''}`; }
  return l;
}
export { parsearSEN } from './capacidades.mjs';

/**
 * Entrada del USB: separa líneas de texto y, a la vez, busca tramas binarias de la caja.
 * @param {(linea:string, origen:'texto'|'binario')=>void} onLinea
 */
/** Byte de RSSI que añade el LR02 con AT+DRSSI1 → dBm (vale si lo da con signo, -60 = 0xC4, o en positivo, 60 = -60 dBm). */
export const rssiDeByte = b => (b >= 128 ? b - 256 : -b);

export class EntradaUSB {
  /** @param {(linea:string, origen:'texto'|'binario')=>void} onLinea @param {{esperaRssiMs?:number}} [o] */
  constructor(onLinea, o = {}) {
    this.onLinea = onLinea; this.buf = new Uint8Array(3 + MAX_CARGA + 2); this.n = 0; this.total = 0; this.texto = []; this.buenas = 0; this.malas = 0; this.formato = null;
    // RSSI del LR02 de tierra (AT+DRSSI1): un byte justo detrás de cada trama. Se detecta solo: si 3 tramas seguidas
    // traen exactamente 1 byte suelto detrás, a partir de ahí ese byte es el RSSI. Sin AT+DRSSI1 no cambia nada.
    this.conRssi = false; this.racha = 0; this.fallosRssi = 0; this.sueltos = 0; this.pend = null; this.esperaRssiMs = o.esperaRssiMs ?? 300; this.rssi = null;
  }
  /** @param {Uint8Array|Buffer|number[]|string} trozo (una cadena se toma como una línea ya completa) */
  meter(trozo) {
    if (typeof trozo === 'string') { this._texto(trozo); return; }
    for (const b of trozo) {
      if (this.pend) { this._soltar(rssiDeByte(b)); this._caracter(b); continue; } // este byte es el RSSI de la trama anterior
      this.sueltos++; this._binario(b); this._caracter(b);
    }
  }
  /** Saca la línea de la trama que esperaba su RSSI. @param {number|null} rssi */
  _soltar(rssi) {
    const p = this.pend; this.pend = null; clearTimeout(p.reloj);
    if (rssi == null) { if (++this.fallosRssi >= 3) { this.conRssi = false; this.racha = 0; } } else { this.fallosRssi = 0; this.rssi = rssi; }
    this.onLinea(p.c.tipo === 'datos' ? lineaTLM(p.c, rssi ?? '') : lineaSEN(p.c), 'binario');
  }
  _texto(l) { l = l.replace(/\r$/, ''); if (/^\$(TLM|SEN|SD),/.test(l)) { this.formato ||= 'texto'; this.onLinea(l.trim(), 'texto'); } }
  _caracter(b) {
    if (b === 10) { if (this.texto.length) { const l = Buffer.from(this.texto).toString('utf8'); this.texto = []; this._texto(l); } return; }
    if (this.texto.length < 600) this.texto.push(b); else this.texto = [];
  }
  _binario(b) {
    const n = this.n;
    if (n === 0 && b !== SYNC0) return;
    if (n === 1 && b !== SYNC1) { this.n = b === SYNC0 ? 1 : 0; return; }
    if (n === 2) { if (b < 8 || b > MAX_CARGA) { this.n = 0; return; } this.total = 5 + b; }
    this.buf[this.n++] = b;
    if (this.n < 3 || this.n < this.total) return;
    this.n = 0;
    const len = this.buf[2];
    if ((this.buf[3 + len] | (this.buf[4 + len] << 8)) !== crc16(this.buf, 2, 3 + len)) { this.malas++; return; }
    const c = leerCarga(this.buf.slice(3, 3 + len));
    if (!c) { this.malas++; return; }
    this.buenas++; this.formato ||= 'binario';
    // ¿Cuántos bytes sueltos hubo entre la trama anterior y esta? (1 siempre = el LR02 añade el RSSI)
    const entre = this.sueltos - (5 + len); this.sueltos = 0;
    if (!this.conRssi && this.buenas > 1) { this.racha = entre === 1 ? this.racha + 1 : 0; if (this.racha >= 3) { this.conRssi = true; this.fallosRssi = 0; } }
    if (this.conRssi) { this.pend = { c, reloj: setTimeout(() => this.pend && this._soltar(null), this.esperaRssiMs) }; this.pend.reloj.unref?.(); return; }
    this.onLinea(c.tipo === 'datos' ? lineaTLM(c) : lineaSEN(c), 'binario');
  }
}

/** Arma una trama de DATOS a partir de un paquete (como el de parsearTLM): para el simulador y las pruebas. */
export function empaquetar(p) {
  const P = [], fin = v => typeof v === 'number' && Number.isFinite(v); let m = 0;
  const u8 = x => P.push(x & 0xFF), u16 = x => { u8(x); u8(x >> 8); }, u32 = x => { u16(x & 0xFFFF); u16((x >>> 16) & 0xFFFF); };
  const r = Math.round;
  const campos = [
    [fin(p.lat) && fin(p.lon), () => { u32(r(p.lat * 1e7) | 0); u32(r(p.lon * 1e7) | 0); }], [fin(p.alt_gps ?? (fin(p.vz) ? NaN : p.alt)), () => u16(r((p.alt_gps ?? p.alt) * 10))],
    [fin(p.gs), () => u16(r(p.gs * 100))], [fin(p.crs), () => u16(r(p.crs * 100))], [fin(p.vz_gps), () => u16(r(p.vz_gps * 100))],
    [fin(p.fix), () => { u8(fin(p.hacc) ? Math.min(254, r(p.hacc * 10)) : 255); u8(p.fix); u8(p.sats ?? 0); }], [fin(p.hdg), () => u16(r(p.hdg * 10))], [fin(p.vpil), () => u16(r(p.vpil * 1000))],
    [fin(p.vz) && fin(p.alt), () => u16(r(p.alt * 10))], [fin(p.vz), () => u16(r(p.vz * 100))], [fin(p.pitch), () => { u16(r(p.pitch * 100)); u16(r((p.roll ?? 0) * 100)); }],
    [fin(p.nz), () => { u16(r(p.nz * 1000)); u16(r((p.ax ?? 0) * 100)); }], [fin(p.vbat), () => u16(r(p.vbat * 1000))], [fin(p.ibat), () => { u16(r(p.ibat * 100)); u16(r(p.mah ?? 0)); }],
    [fin(p.thr), () => { u8(r(p.thr)); u8(r(p.ele ?? 0)); }]];
  campos.forEach(([si], i) => { if (si) m |= 1 << i; });
  u8(VERSION); u8(TIPO_DATOS); u16(p.seq ?? 0); u32(p.t_ms >>> 0); u16(m);
  campos.forEach(([si, w]) => { if (si) w(); });
  const t = new Uint8Array(5 + P.length); t[0] = SYNC0; t[1] = SYNC1; t[2] = P.length; t.set(P, 3);
  const c = crc16(t, 2, 3 + P.length); t[3 + P.length] = c & 0xFF; t[4 + P.length] = c >> 8;
  return t;
}

/** Tiempo en el aire de un paquete LoRa (Semtech AN1200.13), ms. Igual que ucagToaMs. */
export function toaMs(bytes, sf, bwKHz, cr = 1, preambulo = 8, cabecera = true, crc = true) {
  const ts = (1 << sf) / bwKHz, de = ts > 16 ? 1 : 0;
  const num = 8 * bytes - 4 * sf + 28 + (crc ? 16 : 0) - (cabecera ? 0 : 20);
  const nP = Math.max(0, Math.ceil(num / (4 * (sf - 2 * de))) * (cr + 4));
  return (preambulo + 4.25 + 8 + nP) * ts;
}
