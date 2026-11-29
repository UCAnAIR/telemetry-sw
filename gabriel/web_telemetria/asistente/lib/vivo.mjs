// Vuelos en vivo: a partir de las líneas $TLM, detecta despegue y aterrizaje,
// guarda cada vuelo con sus resultados y da series para la IA.
import { CAMPOS_TLM } from './simulador.mjs';

const R2D = 180 / Math.PI, D2R = Math.PI / 180;

/** Convierte una línea $TLM en objeto (null si no es válida). @param {string} l */
export function parsearTLM(l) {
  if (typeof l !== 'string' || !l.startsWith('$TLM,')) return null;
  const f = l.trim().slice(5).split(',');
  if (f.length < 15) return null;
  const o = {};
  CAMPOS_TLM.forEach((k, i) => { const v = parseFloat(f[i]); o[k] = Number.isFinite(v) ? v : null; });
  return o.t_ms == null ? null : o;
}

/** Distancia entre dos puntos GPS en metros. */
export function haversine(la1, lo1, la2, lo2) {
  const R = 6371000, a = Math.sin((la2 - la1) * D2R / 2) ** 2 + Math.cos(la1 * D2R) * Math.cos(la2 * D2R) * Math.sin((lo2 - lo1) * D2R / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}
const conGPS = p => p.fix > 0 && Number.isFinite(p.lat) && Number.isFinite(p.lon) && !(p.lat === 0 && p.lon === 0);

/** Umbrales del detector (en tiempo del avión, t_ms, así no le afectan los paquetes perdidos ni la velocidad de la simulación). */
export const UMBRALES = {
  altAire: 3,        // m sobre la altura de salida
  vAire: 6,          // m/s respecto al suelo
  sostenAire: 1.5,   // s seguidos cumpliendo «en el aire»
  vTierra: 1,        // m/s
  altTierra: 1.5,    // m de la altura de salida
  sostenTierra: 10,  // s parado y a la altura de salida
  sinDatos: 120,     // s sin paquetes en el aire: se da el vuelo por terminado (enlace perdido)
  previo: 40,        // s de datos antes del despegue que se guardan (carrera de despegue)
  altAireGps: 5,     // m: sin barómetro, la altura del GPS tiene ±1–2 m de ruido y deriva
  altTierraGps: 4,   // m
  // Solo GPS: su altura deriva (8–15 m en unos minutos con la caja quieta, 28/11/2026), pero su velocidad (Doppler) es fiable.
  // Así que sin barómetro hace falta moverse de verdad: velocidad de vuelo, o subir y a la vez moverse.
  vMovGps: 3,        // m/s: con la subida de altura, además hay que ir al menos a esto
  sostenAireGps: 3,  // s seguidos (≈3 paquetes a 1 Hz): un salto suelto de velocidad del GPS no basta
};

/** Mínimos para que un vuelo en vivo se trate como real (si no, se guarda como «posible falso despegue» y la IA no lo resume sola). */
export const MINIMOS_VUELO = { duracion_s: 15, altura_m: 8, v_suelo_ms: 7 };
/** @param {object} m resultados de resultadosVivo @returns {string|null} por qué parece un falso despegue, o null si parece un vuelo */
export function vueloDudoso(m) {
  const u = MINIMOS_VUELO, por = [];
  if (!(m.v_suelo_max_ms >= u.v_suelo_ms)) por.push(`velocidad máx. ${Number.isFinite(m.v_suelo_max_ms) ? m.v_suelo_max_ms.toFixed(1) : '?'} m/s (< ${u.v_suelo_ms})`);
  if (!(m.altura_max_m >= u.altura_m)) por.push(`altura máx. ${Number.isFinite(m.altura_max_m) ? m.altura_max_m.toFixed(1) : '?'} m (< ${u.altura_m})`);
  if (!(m.duracion_vuelo_s >= u.duracion_s)) por.push(Number.isFinite(m.duracion_vuelo_s) ? `${m.duracion_vuelo_s.toFixed(0)} s en el aire (< ${u.duracion_s})` : 'no se ve despegue ni toma');
  return por.length ? por.join('; ') : null;
}

/**
 * Detector de despegue y aterrizaje.
 * - En el aire: altura > 3 m sobre la salida o v_suelo > 6 m/s, sostenido 1,5 s.
 * - Aterrizado: v_suelo < 1 m/s y altura a menos de 1,5 m de la salida durante 10 s.
 * Un paquete perdido no rompe la cuenta: se mira el tiempo del avión entre paquetes.
 */
export class DetectorVuelo {
  /** @param {{onDespegue?:(info:object)=>void, onAterrizaje?:(vuelo:{paquetes:object[], motivo:string})=>void, umbrales?:object}} o */
  constructor(o = {}) { this.o = o; this.u = { ...UMBRALES, ...(o.umbrales || {}) }; this.reiniciar(); }
  reiniciar() { this.fase = 'tierra'; this.previos = []; this.paquetes = []; this.desdeAire = null; this.desdeTierra = null; this.alt0 = null; this.ultimo = null; }

  /** Altura de salida: la referencia fijada en tierra si la hay; si no, mediana de la altura en tierra de los últimos segundos. */
  _alturaSalida() {
    if (Number.isFinite(this.refAlt0)) return this.refAlt0;
    const a = this.previos.filter(p => Number.isFinite(p.alt) && (p.gs ?? 0) < this.u.vTierra).map(p => p.alt).sort((x, y) => x - y);
    return a.length ? a[a.length >> 1] : (this.previos.find(p => Number.isFinite(p.alt))?.alt ?? 0);
  }

  /** @param {object} p paquete ya parseado (de parsearTLM) */
  añadir(p) {
    if (!p || p.t_ms == null) return;
    const t = p.t_ms / 1000;
    // El reloj del avión ha vuelto atrás (se reinició la caja): se empieza de cero.
    if (this.ultimo && p.t_ms < this.ultimo.t_ms - 5000) { if (this.fase === 'aire') this._terminar('reinicio de la caja'); this.reiniciar(); }
    if (this.ultimo && p.t_ms <= this.ultimo.t_ms) return; // duplicado
    this.ultimo = p;
    if (this.fase === 'tierra') {
      this.previos.push(p);
      while (this.previos.length && t - this.previos[0].t_ms / 1000 > this.u.previo) this.previos.shift();
      const alt0 = this._alturaSalida();
      // Sin barómetro (la altura es la del GPS): umbral de altura mayor por el ruido del GPS
      const sinBaro = !Number.isFinite(p.vz) && Number.isFinite(p.vz_gps);
      const gs = p.gs ?? 0, sube = Number.isFinite(p.alt) && p.alt - alt0 > (sinBaro ? this.u.altAireGps : this.u.altAire);
      const aire = sinBaro ? gs > this.u.vAire || (sube && gs > this.u.vMovGps) : sube || gs > this.u.vAire;
      if (!aire) { this.desdeAire = null; return; }
      if (this.desdeAire == null) this.desdeAire = t;
      if (t - this.desdeAire >= (sinBaro ? this.u.sostenAireGps : this.u.sostenAire)) {
        this.fase = 'aire'; this.alt0 = alt0; this.paquetes = this.previos.slice(); this.previos = []; this.desdeTierra = null;
        this.o.onDespegue?.({ t_ms: p.t_ms, alt0 });
      }
      return;
    }
    // En el aire
    this.paquetes.push(p);
    const tolT = !Number.isFinite(p.vz) && Number.isFinite(p.vz_gps) ? this.u.altTierraGps : this.u.altTierra;
    const parado = (p.gs ?? 99) < this.u.vTierra && (!Number.isFinite(p.alt) || Math.abs(p.alt - this.alt0) < tolT);
    if (!parado) { this.desdeTierra = null; return; }
    if (this.desdeTierra == null) this.desdeTierra = t;
    if (t - this.desdeTierra >= this.u.sostenTierra) this._terminar('aterrizaje');
  }

  /** Llamar cada pocos segundos: si en el aire no llega nada en 2 min, se cierra el vuelo. @param {number} msSinDatos */
  comprobarSilencio(msSinDatos) {
    if (this.fase !== 'aire') return;
    // Ya estaba parado en el suelo y la caja deja de emitir (la apagan): es un aterrizaje.
    if (this.desdeTierra != null && msSinDatos > 5000) this._terminar('aterrizaje');
    else if (msSinDatos > this.u.sinDatos * 1000) this._terminar('enlace perdido');
  }

  /** Fuerza el final (p. ej. al parar una simulación). */
  forzar(motivo = 'detenido') { if (this.fase === 'aire') this._terminar(this.desdeTierra != null ? 'aterrizaje' : motivo); }

  _terminar(motivo) {
    const paquetes = this.paquetes, alt0 = this.alt0;
    this.fase = 'tierra'; this.paquetes = []; this.previos = []; this.desdeAire = null; this.desdeTierra = null;
    this.o.onAterrizaje?.({ paquetes, motivo, alt0 });
  }
}

const r = (v, d = 2) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

/**
 * Resultados de un vuelo en vivo (radio a ~2 Hz). Son cifras aproximadas:
 * la SD a 100 Hz es la referencia.
 * @param {object[]} P paquetes del vuelo (incluye unos segundos antes del despegue)
 * @param {number} alt0 altura de salida
 */
export function resultadosVivo(P, alt0 = 0) {
  const u = UMBRALES;
  const tt = p => p.t_ms / 1000;
  const fin = v => Number.isFinite(v);
  // Despegue: primer paquete con más de 1 m sobre la salida y moviéndose (la velocidad sola no vale: se pasa de 6 m/s a media carrera).
  let iLO = P.findIndex(p => fin(p.alt) && p.alt - alt0 > 1 && (p.gs ?? 0) > 3);
  if (iLO < 0) iLO = P.findIndex(p => (p.gs ?? 0) > u.vAire);
  // …y se retrocede hasta donde empieza la subida (el barómetro va con retraso).
  else while (iLO > 0 && ((P[iLO - 1].alt ?? 0) - alt0 > 0.3 || (P[iLO - 1].vz ?? 0) > 0.3)) iLO--;
  let iRoll = -1;
  for (let i = Math.max(0, iLO); i >= 0; i--) { if ((P[i].gs ?? 0) < 1 && ((P[i].thr ?? 0) < 30)) { iRoll = i; break; } }
  // Toma: último paquete por encima de 1 m
  let iTD = -1; for (let i = P.length - 1; i >= 0; i--) if (fin(P[i].alt) && P[i].alt - alt0 > 1) { iTD = i + 1 < P.length ? i + 1 : i; break; }
  const enAire = iLO >= 0 && iTD > iLO ? P.slice(iLO, iTD + 1) : P;
  const vals = k => enAire.map(p => p[k]).filter(fin);
  const max = a => (a.length ? Math.max(...a) : NaN), min = a => (a.length ? Math.min(...a) : NaN), med = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
  let dist = 0, prev = null;
  for (const p of enAire) { if (!conGPS(p)) continue; if (prev) { const d = haversine(prev.lat, prev.lon, p.lat, p.lon); if (d < 200) dist += d; } prev = p; }
  let dTO = NaN;
  if (iLO > 0 && iRoll >= 0) { const a = P.slice(iRoll, iLO + 1).filter(conGPS); if (a.length >= 2) dTO = haversine(a[0].lat, a[0].lon, a[a.length - 1].lat, a[a.length - 1].lon); }
  // α estimado = θ − γ (sin la corrección i_w, que solo se conoce con la SD)
  const alfas = enAire.filter(p => fin(p.pitch) && (p.gs ?? 0) > 4).map(p => p.pitch - Math.atan2(p.vz ?? 0, p.gs) * R2D);
  // Enlace: paquetes perdidos por los huecos en el número de secuencia
  const seqs = P.map(p => p.seq).filter(fin);
  let perdidos = 0; for (let i = 1; i < seqs.length; i++) { const g = seqs[i] - seqs[i - 1] - 1; if (g > 0 && g < 1000) perdidos += g; }
  const esperados = seqs.length ? seqs[seqs.length - 1] - seqs[0] + 1 : 0;
  const altRel = vals('alt').map(a => a - alt0);
  const p0 = P.find(conGPS);
  // Energía (sensor INA219 de la batería de vuelo), solo si las líneas traen ibat
  const conI = P.filter(p => fin(p.ibat) && fin(p.t_ms));
  let wh = 0; for (let i = 1; i < conI.length; i++) { const dt = (conI[i].t_ms - conI[i - 1].t_ms) / 1000; if (dt > 0 && dt < 10 && fin(conI[i].vbat) && fin(conI[i - 1].vbat)) wh += ((conI[i].vbat * conI[i].ibat + conI[i - 1].vbat * conI[i - 1].ibat) / 2) * dt / 3600; }
  const mahs = P.map(p => p.mah).filter(fin);
  return {
    duracion_vuelo_s: r(iLO >= 0 && iTD > iLO ? tt(P[iTD]) - tt(P[iLO]) : NaN, 1),
    t_despegue_s: r(iLO >= 0 ? tt(P[iLO]) - tt(P[0]) : NaN, 1),
    altura_max_m: r(max(altRel), 1),
    vz_max_ms: r(max(vals('vz').length ? vals('vz') : vals('vz_gps'))), vz_min_ms: r(min(vals('vz').length ? vals('vz') : vals('vz_gps'))),
    v_suelo_max_ms: r(max(vals('gs'))),
    distancia_recorrida_m: r(dist, 0),
    dist_despegue_gps_m: r(dTO, 1),
    alfa_medio_deg: r(med(alfas), 1), alfa_max_deg: r(max(alfas), 1),
    n_max_g: r(max(vals('nz'))),
    bateria_min_v: r(min(P.map(p => p.vbat).filter(fin))),
    corriente_max_a: conI.length ? r(max(conI.map(p => p.ibat)), 2) : null, corriente_media_a: conI.length ? r(med(conI.map(p => p.ibat)), 2) : null,
    potencia_max_w: conI.length ? r(max(conI.filter(p => fin(p.vbat)).map(p => p.vbat * p.ibat)), 1) : null,
    mah_consumidos: mahs.length ? r(mahs[mahs.length - 1] - mahs[0], 0) : null, energia_wh: conI.length > 1 ? r(wh, 2) : null,
    paquetes: P.length, paquetes_perdidos_pct: r(esperados ? perdidos / esperados * 100 : NaN, 1),
    rssi_medio_dbm: r(med(P.map(p => p.rssi).filter(fin)), 0), rssi_min_dbm: r(min(P.map(p => p.rssi).filter(fin)), 0),
    snr_medio_db: r(med(P.map(p => p.snr).filter(fin)), 1), snr_min_db: r(min(P.map(p => p.snr).filter(fin)), 1),
    t_ms_ini: P[0]?.t_ms ?? null, t_ms_fin: P[P.length - 1]?.t_ms ?? null,
    lat0: p0 ? r(p0.lat, 7) : null, lon0: p0 ? r(p0.lon, 7) : null,
  };
}

/** Variables del vivo que la IA puede pedir con get_serie_vivo. */
export const VARIABLES_VIVO = {
  altura_m: ['alt', 'altura barométrica'], vz_ms: ['vz', 'velocidad vertical'], v_suelo_ms: ['gs', 'velocidad GPS'],
  cabeceo_deg: ['pitch', 'cabeceo'], alabeo_deg: ['roll', 'alabeo'], n_g: ['nz', 'factor de carga'], ax_ms2: ['ax', 'aceleración longitudinal'],
  acelerador_pct: ['thr', 'acelerador'], profundidad_pct: ['ele', 'profundidad'], bateria_v: ['vbat', 'tensión de la batería'], corriente_a: ['ibat', 'corriente de la batería'], mah: ['mah', 'mAh consumidos'], rssi_dbm: ['rssi', 'RSSI'], snr_db: ['snr', 'SNR'],
};

/**
 * Serie del vivo como CSV (t en s desde el primer paquete del vuelo), como mucho 400 filas.
 * @param {object[]} P @param {{variables?:string[], t0?:number, t1?:number, paso_s?:number}} e
 */
export function serieVivo(P, e = {}) {
  if (!P.length) return { error: 'Este vuelo no tiene paquetes.' };
  const vars = (Array.isArray(e.variables) ? e.variables : []).filter(v => v in VARIABLES_VIVO);
  if (!vars.length) return { error: `Pide alguna de estas variables: ${Object.keys(VARIABLES_VIVO).join(', ')}` };
  const T = P.map(p => (p.t_ms - P[0].t_ms) / 1000), tA = 0, tB = T[T.length - 1];
  const t0 = Number.isFinite(e.t0) ? Math.max(tA, e.t0) : tA, t1 = Number.isFinite(e.t1) ? Math.min(tB, e.t1) : tB;
  const paso = Math.max(Number(e.paso_s) || 0, 0.5, (t1 - t0) / 399);
  const filas = ['t_s,' + vars.join(',')];
  let sig = t0;
  for (let i = 0; i < P.length && filas.length <= 400; i++) {
    if (T[i] < t0 - 1e-9 || T[i] + 1e-9 < sig) continue;
    if (T[i] > t1 + 1e-9) break;
    sig = T[i] + paso;
    filas.push([T[i], ...vars.map(v => P[i][VARIABLES_VIVO[v][0]])].map(x => (x == null || !Number.isFinite(+x) ? '' : (+x).toFixed(2))).join(','));
  }
  return { paso_s: +paso.toFixed(2), filas: filas.length - 1, csv: filas.join('\n'), nota: 'Telemetría por radio a ~2 Hz: faltan los paquetes perdidos.' };
}

// ------------------------------------------------------------------ viento en vivo (método del círculo)
const fin = v => Number.isFinite(v);
/**
 * Ajuste de una circunferencia a los vectores de velocidad GPS (E, N) de un giro completo.
 * El centro es el vector viento (hacia dónde sopla) y el radio, la velocidad del aire.
 * Método algebraico de Kåsa (mínimos cuadrados de x² + y² + D·x + E·y + F = 0).
 * @param {{e:number, n:number}[]} P
 */
export function ajustarCirculo(P) {
  let Sx = 0, Sy = 0, Sxx = 0, Syy = 0, Sxy = 0, Sxz = 0, Syz = 0, Sz = 0; const N = P.length;
  for (const { e: x, n: y } of P) { const z = x * x + y * y; Sx += x; Sy += y; Sxx += x * x; Syy += y * y; Sxy += x * y; Sxz += x * z; Syz += y * z; Sz += z; }
  // [Sxx Sxy Sx; Sxy Syy Sy; Sx Sy N]·[D E F] = −[Sxz Syz Sz]
  const M = [[Sxx, Sxy, Sx, -Sxz], [Sxy, Syy, Sy, -Syz], [Sx, Sy, N, -Sz]];
  for (let c = 0; c < 3; c++) {
    let p = c; for (let r = c + 1; r < 3; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]]; if (Math.abs(M[c][c]) < 1e-12) return null;
    for (let r = 0; r < 3; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k < 4; k++) M[r][k] -= f * M[c][k]; }
  }
  const D = M[0][3] / M[0][0], E = M[1][3] / M[1][1], F = M[2][3] / M[2][2];
  const ce = -D / 2, cn = -E / 2, r2 = ce * ce + cn * cn - F; if (!(r2 > 0)) return null;
  const R = Math.sqrt(r2);
  const rms = Math.sqrt(P.reduce((s, p) => s + (Math.hypot(p.e - ce, p.n - cn) - R) ** 2, 0) / N);
  return { ce, cn, R, rms };
}

/**
 * Estima el viento en vivo cada vez que el avión completa un giro continuo de 360°.
 * Recibe los paquetes (gs, crs, t_ms) y devuelve una estimación nueva cuando cierra un círculo.
 */
export class EstimadorViento {
  constructor(o = {}) { this.vMin = o.vMin ?? 4; this.maxRms = o.maxRms ?? 1.5; this.reiniciar(); this.estimaciones = []; }
  reiniciar() { this.pts = []; this.giro = 0; this.sentido = 0; this.ultimo = null; }
  /** @returns {null | {v:number, desde_deg:number, va:number, t_ms:number, hora:string, puntos:number, rms:number, vmax:number, vmin:number, sentido:string}} */
  añadir(p, cuando = new Date()) {
    if (!p || !fin(p.gs) || !fin(p.crs) || !fin(p.t_ms)) return null;
    if (this.ultimo && p.t_ms <= this.ultimo.t_ms) { if (p.t_ms < this.ultimo.t_ms - 5000) this.reiniciar(); else return null; } // duplicado, o la caja se reinició
    else if (this.ultimo && p.t_ms - this.ultimo.t_ms > 4000) this.reiniciar(); // hueco largo: el giro no vale
    if (p.gs < this.vMin) { this.reiniciar(); return null; }
    if (this.ultimo) {
      let d = p.crs - this.ultimo.crs; d = ((d + 540) % 360) - 180;
      const s = Math.sign(d);
      if (Math.abs(d) > 90) { this.reiniciar(); }
      else if (Math.abs(d) >= 1) {
        if (this.sentido && s !== this.sentido) { this.pts = this.pts.slice(-1); this.giro = 0; } // cambia el sentido: se empieza el giro otra vez
        this.sentido = s; this.giro += d;
      }
    }
    this.ultimo = p;
    this.pts.push({ e: p.gs * Math.sin(p.crs * D2R), n: p.gs * Math.cos(p.crs * D2R), gs: p.gs, crs: p.crs, t_ms: p.t_ms, giro: this.giro });
    if (this.pts.length > 400) this.pts.shift();
    if (Math.abs(this.giro) < 360 || this.pts.length < 8) return null;
    // solo los puntos de la última vuelta completa (360°)
    let i0 = 0; for (let i = this.pts.length - 1; i >= 0; i--) if (Math.abs(this.giro - this.pts[i].giro) >= 360) { i0 = i; break; }
    const P = this.pts.slice(i0), c = P.length >= 8 ? ajustarCirculo(P) : null;
    const sentido = this.sentido > 0 ? 'derecha' : 'izquierda';
    this.reiniciar();
    if (!c || c.rms > this.maxRms || Math.hypot(c.ce, c.cn) > 0.7 * c.R) return null; // círculo de mala calidad: se descarta
    const vmax = Math.max(...P.map(x => x.gs)), vmin = Math.min(...P.map(x => x.gs));
    const est = { v: r(Math.hypot(c.ce, c.cn), 2), desde_deg: r(((Math.atan2(c.ce, c.cn) * R2D) + 180 + 360) % 360, 0), va: r(c.R, 2),
      t_ms: P[P.length - 1].t_ms, hora: new Date(cuando).toISOString(), puntos: P.length, rms: r(c.rms, 2), vmax: r(vmax, 2), vmin: r(vmin, 2), v_maxmin: r((vmax - vmin) / 2, 2), sentido,
      metodo: 'círculo completo con el GPS (ajuste de circunferencia a la velocidad respecto al suelo)' };
    this.estimaciones.push(est); if (this.estimaciones.length > 20) this.estimaciones.shift();
    return est;
  }
}

/** Velocidad del aire horizontal (m/s) con el viento: |V_suelo − V_viento| (vectores). */
export function vAire(gs, crs, viento) {
  if (!fin(gs) || !fin(crs) || !viento || !fin(viento.v) || !fin(viento.desde_deg)) return NaN;
  const hacia = (viento.desde_deg + 180) * D2R;
  return Math.hypot(gs * Math.sin(crs * D2R) - viento.v * Math.sin(hacia), gs * Math.cos(crs * D2R) - viento.v * Math.cos(hacia));
}

// ------------------------------------------------------------------ viento continuo con la brújula
/**
 * Viento por mínimos cuadrados con el rumbo de proa (brújula, ψ) y la velocidad GPS en una ventana:
 *   V_suelo,E = V_aire·sen ψ + W_E ;  V_suelo,N = V_aire·cos ψ + W_N
 * Incógnitas: V_aire, W_E, W_N (constantes en la ventana). Hace falta que el rumbo cambie bastante
 * (si no, V_aire y el viento no se separan). La brújula se perturba con el motor: se da su calidad.
 * @param {{gs:number, crs:number, hdg:number}[]} P
 */
export function vientoPorBrujula(P) {
  const Q = P.filter(p => fin(p.gs) && fin(p.crs) && fin(p.hdg) && p.gs > 4);
  if (Q.length < 10) return null;
  let sx = 0, sy = 0; for (const p of Q) { sx += Math.sin(p.hdg * D2R); sy += Math.cos(p.hdg * D2R); }
  const concentracion = Math.hypot(sx, sy) / Q.length; // 1 = siempre el mismo rumbo; 0 = rumbos repartidos
  if (concentracion > 0.85) return { sinVariacion: true, puntos: Q.length, concentracion: r(concentracion, 2) };
  // ecuaciones normales 3×3 para x = [Va, WE, WN]
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
  const filas = [];
  for (const p of Q) {
    const s = Math.sin(p.hdg * D2R), c = Math.cos(p.hdg * D2R), e = p.gs * Math.sin(p.crs * D2R), n = p.gs * Math.cos(p.crs * D2R);
    filas.push([[s, 1, 0], e], [[c, 0, 1], n]);
  }
  for (const [f, y] of filas) for (let i = 0; i < 3; i++) { b[i] += f[i] * y; for (let j = 0; j < 3; j++) A[i][j] += f[i] * f[j]; }
  const M = A.map((f, i) => [...f, b[i]]);
  for (let c = 0; c < 3; c++) { let p = c; for (let k = c + 1; k < 3; k++) if (Math.abs(M[k][c]) > Math.abs(M[p][c])) p = k; [M[c], M[p]] = [M[p], M[c]]; if (Math.abs(M[c][c]) < 1e-9) return null; for (let k = 0; k < 3; k++) if (k !== c) { const f = M[k][c] / M[c][c]; for (let j = c; j < 4; j++) M[k][j] -= f * M[c][j]; } }
  const [Va, WE, WN] = [0, 1, 2].map(i => M[i][3] / M[i][i]);
  const rms = Math.sqrt(filas.reduce((s, [f, y]) => s + (f[0] * Va + f[1] * WE + f[2] * WN - y) ** 2, 0) / filas.length);
  return { v: r(Math.hypot(WE, WN), 2), desde_deg: r(((Math.atan2(WE, WN) * R2D) + 540) % 360, 0), va: r(Va, 2), puntos: Q.length, rms: r(rms, 2), concentracion: r(concentracion, 2),
    // rms (m/s) por encima de 0,6: V aire o viento no fueron constantes (pérdida, ráfagas, brújula perturbada)
    buena: rms < 0.6 && concentracion < 0.7, metodo: 'brújula + GPS por mínimos cuadrados (ventana deslizante)' };
}

/** Ventana deslizante para el viento con la brújula: una estimación cada «cada» paquetes. */
export class VientoBrujula {
  constructor(o = {}) { this.ventana = o.ventana ?? 40; this.cada = o.cada ?? 10; this.P = []; this.k = 0; this.ultima = null; }
  añadir(p, cuando = new Date()) {
    if (!p || !fin(p.hdg) || !fin(p.gs) || !fin(p.crs)) return null;
    this.P.push(p); if (this.P.length > this.ventana) this.P.shift();
    if (++this.k % this.cada) return null;
    const w = vientoPorBrujula(this.P);
    if (!w || w.sinVariacion) return null;
    this.ultima = { ...w, hora: new Date(cuando).toISOString(), t_ms: p.t_ms };
    return this.ultima;
  }
}
