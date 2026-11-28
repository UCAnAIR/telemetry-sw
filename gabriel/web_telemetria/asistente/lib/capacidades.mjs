// Sensores y CAPACIDADES: qué sensores hay y funcionan, qué se puede calcular con ellos (y con qué calidad),
// referencias en tierra, marcas del ayudante y el análisis del vuelo con lo que haya llegado.
// Un solo producto: se vuela con los sensores que haya y se calcula lo que se pueda.
// Este archivo NO importa nada: web/build.py lo mete tal cual en la web (como CAP.*), así el portátil
// y el navegador calculan exactamente lo mismo.

const SG_D2R = Math.PI / 180, SG_R2D = 180 / Math.PI, SG_G = 9.80665;
const sgFin = v => typeof v === 'number' && Number.isFinite(v);
const sgMedia = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
const sgDesv = a => { if (a.length < 2) return NaN; const m = sgMedia(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const sgMediana = a => { if (!a.length) return NaN; const b = a.slice().sort((x, y) => x - y); return b[b.length >> 1]; };
const sgR = (v, d = 2) => (sgFin(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
/** E, N (m) de un punto respecto a otro (aproximación plana, vale para unos km). */
function sgENU(lat0, lon0, lat, lon) { return [(lon - lon0) * SG_D2R * 6371000 * Math.cos(lat0 * SG_D2R), (lat - lat0) * SG_D2R * 6371000]; }
const sgConGPS = p => p && p.fix > 0 && sgFin(p.lat) && sgFin(p.lon) && !(p.lat === 0 && p.lon === 0);
/** Velocidad del aire horizontal con un viento {v, desde_deg}. */
function sgVAire(gs, crs, W) {
  if (!sgFin(gs)) return NaN; if (!W || !sgFin(W.v) || !sgFin(W.desde_deg) || !sgFin(crs)) return gs;
  const h = (W.desde_deg + 180) * SG_D2R;
  return Math.hypot(gs * Math.sin(crs * SG_D2R) - W.v * Math.sin(h), gs * Math.cos(crs * SG_D2R) - W.v * Math.cos(h));
}

/**
 * SENSORES de la caja del avión. «campos»: los de la línea $TLM que da (si llega alguno con valor, está presente).
 * «sin»: qué se pierde si falta (para el apartado Sensores y la IA).
 */
export const SENSORES = [
  { k: 'imu', t: 'IMU (BMI160)', campos: ['pitch', 'roll', 'nz', 'ax'], i2c: '0x68 / 0x69', sin: 'sin IMU: no hay actitud (cabeceo, alabeo), ángulo de ataque ni factor de carga; el despegue se detecta solo con el GPS' },
  { k: 'baro', t: 'Barómetro (BMP280)', campos: ['vz'], i2c: '0x76 / 0x77', sin: 'sin barómetro: la altura y la v_z salen del GPS (ruido de ±1–2 m y ±0,2 m/s)' },
  { k: 'gps', t: 'GPS (u-blox M10 · M100-5883)', campos: ['lat', 'lon', 'gs', 'crs', 'vz_gps', 'hacc'], sin: 'sin GPS: no hay mapa, velocidad, viento, distancias ni planeos (L/D); la casa y la distancia de despegue no se pueden medir' },
  { k: 'mag', t: 'Brújula (QMC5883)', campos: ['hdg'], i2c: '0x0D / 0x1E / 0x2C', sin: 'sin brújula: el viento solo se mide haciendo círculos completos' },
  { k: 'ina', t: 'Corriente y tensión (INA219)', campos: ['ibat', 'mah', 'vbat'], i2c: '0x40–0x4F', sin: 'sin INA219: no hay batería de vuelo, potencia ni energía; el motor parado se deduce del acelerador o de las marcas' },
  { k: 'rc', t: 'Mandos (receptor RC)', campos: ['thr', 'ele'], sin: 'sin mandos: el planeo se detecta por la corriente, las marcas o la v_z' },
  { k: 'sd', t: 'Tarjeta microSD', campos: [], sin: 'sin SD: el análisis fino a 100 Hz no está; se analiza con lo recibido por radio (y lo grabado en la memoria de la caja)' },
  { k: 'radio', t: 'Radio LoRa (enlace)', campos: ['seq'], sin: 'sin enlace: no llega nada en vivo' },
  { k: 'pilas', t: 'Pilas de la electrónica', campos: ['vpil'], sin: 'sin medida de las pilas: vigila el LED de la caja' },
];
const CAP_SENS = Object.fromEntries(SENSORES.map(x => [x.k, x]));

/**
 * CÁLCULOS: cada uno con sus formas de hacerse, de mejor a peor («necesita»: sensores). Se usa la primera posible.
 * calidad: 'alta' | 'media' | 'baja'.
 */
export const CALCULOS = {
  alt: { t: 'Altura', opciones: [{ necesita: ['baro'], como: 'barómetro', calidad: 'alta' }, { necesita: ['gps'], como: 'solo con GPS: menos preciso (±1–2 m)', calidad: 'media' }] },
  vz: { t: 'Velocidad vertical', opciones: [{ necesita: ['baro', 'gps'], como: 'barómetro + GPS fusionados', calidad: 'alta' }, { necesita: ['baro'], como: 'solo barómetro', calidad: 'alta' }, { necesita: ['gps'], como: 'solo con GPS: menos preciso', calidad: 'media' }] },
  gs: { t: 'Velocidad respecto al suelo', opciones: [{ necesita: ['gps'], como: 'GPS', calidad: 'alta' }] },
  va: { t: 'Velocidad del aire', opciones: [{ necesita: ['gps', 'mag'], como: 'GPS corregida con el viento (círculo o brújula)', calidad: 'media' }, { necesita: ['gps'], como: 'GPS corregida con el viento de un círculo', calidad: 'media' }] },
  viento: { t: 'Viento', opciones: [{ necesita: ['gps', 'mag'], como: 'círculo completo o brújula + GPS', calidad: 'media' }, { necesita: ['gps'], como: 'solo con círculos completos', calidad: 'media' }] },
  actitud: { t: 'Cabeceo y alabeo', opciones: [{ necesita: ['imu'], como: 'IMU', calidad: 'alta' }] },
  aoa: { t: 'Ángulo de ataque', opciones: [{ necesita: ['imu', 'baro', 'gps'], como: 'IMU + v_z fusionada + V aire', calidad: 'media' }, { necesita: ['imu', 'gps'], como: 'IMU + v_z y V del GPS', calidad: 'baja' }] },
  nz: { t: 'Factor de carga', opciones: [{ necesita: ['imu'], como: 'IMU', calidad: 'alta' }] },
  despegue: { t: 'Despegue', opciones: [{ necesita: ['imu', 'gps'], como: 'IMU + GPS', calidad: 'alta' }, { necesita: ['gps'], como: 'solo con GPS: ±0,5–1 s', calidad: 'media' }, { necesita: ['baro'], como: 'solo con la altura del barómetro', calidad: 'baja' }] },
  planeo: { t: 'Planeos (L/D)', opciones: [{ necesita: ['gps', 'ina'], como: 'motor parado por la corriente, V aire y v_z', calidad: 'alta' }, { necesita: ['gps', 'rc'], como: 'motor parado por el acelerador', calidad: 'alta' }, { necesita: ['gps'], como: 'por las marcas del ayudante o por la v_z (motor desconocido)', calidad: 'media' }] },
  perdida: { t: 'V de pérdida y C_Lmax', opciones: [{ necesita: ['gps'], como: 'V aire mínima (en la marca «Pérdida» si la hay)', calidad: 'media' }] },
  energia: { t: 'Batería, potencia y energía', opciones: [{ necesita: ['ina'], como: 'INA219', calidad: 'alta' }] },
  posicion: { t: 'Mapa, distancias y casa', opciones: [{ necesita: ['gps'], como: 'GPS', calidad: 'alta' }] },
  enlace: { t: 'Calidad del enlace', opciones: [{ necesita: ['radio'], como: 'paquetes perdidos (y RSSI/SNR si la estación los da)', calidad: 'alta' }] },
};
/**
 * Cómo se calcula «k» con los sensores presentes. @param {Set<string>|string[]} hay
 * @returns {{posible:true, como:string, calidad:string, usa:string[]} | {posible:false, necesita:string[], texto:string}}
 */
export function comoCalcular(k, hay) {
  const H = hay instanceof Set ? hay : new Set(hay || []), C = CALCULOS[k]; if (!C) return { posible: false, necesita: [], texto: '' };
  for (const op of C.opciones) if (op.necesita.every(s => H.has(s))) return { posible: true, como: op.como, calidad: op.calidad, usa: op.necesita };
  const falta = [...new Set(C.opciones[C.opciones.length - 1].necesita.filter(s => !H.has(s)))];
  return { posible: false, necesita: falta, texto: 'necesita: ' + falta.map(s => (CAP_SENS[s] ? CAP_SENS[s].t.split(' (')[0] : s)).join(' + ') };
}
/** Resumen de todos los cálculos con los sensores presentes (para el vuelo, la web y la IA). */
export function capacidades(hay) { return Object.fromEntries(Object.keys(CALCULOS).map(k => [k, comoCalcular(k, hay)])); }
/** Texto para la IA: qué sensores había y qué no se pudo calcular (para que no invente). */
export function notaSensores(sens) {
  if (!sens || !sens.presentes) return '';
  const hay = sens.presentes, no = SENSORES.filter(x => !hay.includes(x.k) && x.k !== 'radio').map(x => x.t);
  const cap = capacidades(hay), imposibles = Object.entries(cap).filter(([, c]) => !c.posible).map(([k, c]) => `${CALCULOS[k].t} (${c.texto})`);
  const peores = Object.entries(cap).filter(([, c]) => c.posible && c.calidad !== 'alta').map(([k, c]) => `${CALCULOS[k].t}: ${c.como}`);
  const fallos = (sens.fallos || []).map(f => `${CAP_SENS[f.k] ? CAP_SENS[f.k].t : f.k} falló en vuelo a los ${f.t_s ?? '?'} s`);
  return `Sensores en este vuelo: ${hay.map(k => CAP_SENS[k] ? CAP_SENS[k].t : k).join(', ') || 'ninguno'}.${no.length ? ` NO INSTALADOS en este vuelo (la caja no los lleva montados): ${no.join(', ')}. Es lo previsto, no un fallo: no lo marques como aviso ni error, no recomiendes revisar su cableado ni esperes sus datos (tampoco el archivo de la SD si no está), y no inventes datos de esos sensores.` : ''}${imposibles.length ? ` No se pudo calcular: ${imposibles.join('; ')} — dilo en vez de suponerlo.` : ''}${peores.length ? ` Calculado con menos precisión: ${peores.join('; ')}.` : ''}${fallos.length ? ` Fallos: ${fallos.join('; ')}.` : ''}`;
}

/** Palabras con las que se nombra cada sensor en los textos de la IA. */
const NOMBRES_SENS = { imu: /\b(imu|bmi160|aceler[oó]metro|giroscopio)\b/i, baro: /\b(bar[oó]metro|bmp280|baro)\b/i, gps: /\bgps\b/i, mag: /\b(br[uú]jula|qmc5883|magnet[oó]metro)\b/i, ina: /\b(ina219|sensor de corriente)\b/i, rc: /\b(receptor|mandos)\b/i, sd: /\b(micro ?sd|tarjeta|sd)\b/i };
/** Magnitudes que solo existen con un sensor concreto: sin él no hay nada que revisar. */
const CLAVE_SENSOR = { alfa_medio_deg: 'imu', alfa_max_deg: 'imu', n_max_g: 'imu', pico_aterrizaje_g: 'imu', vibracion_hz: 'imu', alfa_critico_deg: 'imu', alfa_optimo_deg: 'imu', alfa_optimo_polar_deg: 'imu', CLalfa_por_grado: 'imu', bateria_min_v: 'ina', corriente_max_a: 'ina', mah_consumidos: 'ina' };
/**
 * Quita de la revisión de la IA lo que solo dice que faltan sensores que no estaban instalados
 * (eso ya se sabe y no es un fallo). Lo que falló EN VUELO (sens.fallos) sí se queda.
 * @param {{clave:string,nivel:string,motivo:string,sugerencia:string}[]} items @param {{presentes?:string[], fallos?:{k:string}[]}} sens
 * @returns {{items:object[], quitados:number}}
 */
export function filtrarRevisionSensores(items, sens) {
  if (!Array.isArray(items) || !sens || !Array.isArray(sens.presentes)) return { items: items || [], quitados: 0 };
  const hay = new Set(sens.presentes), fallaron = new Set((sens.fallos || []).map(f => f.k));
  const ausentes = Object.keys(NOMBRES_SENS).filter(k => !hay.has(k) && !fallaron.has(k));
  if (!ausentes.length) return { items, quitados: 0 };
  const FALTA = /(no (lo |los |la |las )?(detect|hab[ií]a|hay|lleg|est[aá]|aparec|exist)|falt|ausen|sin (datos|archivo)|no se detect|esperando la sd)/i;
  const out = items.filter(x => {
    if (CLAVE_SENSOR[x.clave] && ausentes.includes(CLAVE_SENSOR[x.clave])) return false;
    const txt = `${x.motivo} ${x.sugerencia || ''}`;
    const nombra = ausentes.filter(k => NOMBRES_SENS[k].test(txt));
    if (!nombra.length || !FALTA.test(x.motivo)) return true;
    // solo se quita si no habla de otro problema con un sensor que sí estaba
    return [...hay].some(k => NOMBRES_SENS[k] && NOMBRES_SENS[k].test(x.motivo)) && x.clave !== 'general';
  });
  return { items: out, quitados: items.length - out.length };
}

/**
 * Interpreta una línea $SEN.
 * @returns {{seq:number, t_ms:number, firmware:string, vpil:number|null, fix:number, sats:number, sensores:Record<string,{estado:string, edad_s:number|null, errores:number, dir:string}>}|null}
 */
export function parsearSEN(l) {
  if (typeof l !== 'string' || !l.startsWith('$SEN,')) return null;
  const p = l.trim().slice(5).split(','); if (p.length < 6) return null;
  const o = { seq: +p[0], t_ms: +p[1], firmware: p[2], vpil: p[3] === '' ? null : +p[3], fix: +p[4], sats: +p[5], sensores: {} };
  for (const x of p.slice(6)) { const m = x.match(/^(\w+)=(\w+)\/([\d.]*)\/(\d*)\/([0-9A-Fa-f]*)$/); if (m) o.sensores[m[1]] = { estado: m[2], edad_s: m[3] === '' ? null : +m[3], errores: +m[4] || 0, dir: m[5] ? '0x' + m[5].toUpperCase() : '' }; }
  return Number.isFinite(o.t_ms) ? o : null;
}

/**
 * ESTADO DE LOS SENSORES en vivo: con los paquetes (qué campos llegan con valor) y, si la caja lo manda,
 * con su paquete de estado ($SEN: detectados, salud, errores, dirección I2C). Sin $SEN (cajas antiguas), la
 * presencia se deduce de los campos que llegan.
 *   estado: 'ok' (funciona) | 'fallos' (detectado pero falla) | 'no' (no detectado) | 'sin_datos' (dejó de llegar) | 'desconocido'
 */
export class EstadoSensores {
  constructor(o = {}) { this.plazoS = o.plazoS ?? 5; this.reiniciar(); }
  reiniciar() { this.ult = {}; this.vistos = {}; this.tiempos = {}; this.caja = null; this.cajaT = null; this.ultPaq = null; this.ultT = null; this.antes = {}; this.fallos = []; this.n = 0; this.perdidos = 0; this.seqUlt = null; this.ultDatos = {}; }
  /** @param {object} p paquete (parsearTLM) @param {number} ahoraS reloj del receptor en s */
  añadir(p, ahoraS) {
    if (!p) return []; this.n++; this.ultPaq = p; this.ultT = ahoraS;
    if (sgFin(p.seq)) { if (this.seqUlt != null) { const g = p.seq - this.seqUlt - 1; if (g > 0 && g < 1000) this.perdidos += g; } this.seqUlt = p.seq; }
    for (const S of SENSORES) {
      if (S.k === 'sd') continue;
      const vale = S.k === 'radio' || (S.k === 'baro' ? sgFin(p.vz) && !p.vzDeGps : S.campos.some(c => sgFin(p[c])));
      if (!vale) continue;
      this.ult[S.k] = ahoraS; this.vistos[S.k] = true; this.ultDatos[S.k] = p;
      const T = (this.tiempos[S.k] ||= []); T.push(ahoraS); while (T.length && ahoraS - T[0] > 10) T.shift();
    }
    return this._cambios(ahoraS, p.t_ms);
  }
  /** @param {object} sen parsearSEN(...) */
  añadirEstadoCaja(sen, ahoraS) { if (!sen) return []; this.caja = sen; this.cajaT = ahoraS; if (sen.sensores?.sd?.estado === 'ok') { this.ult.sd = ahoraS; this.vistos.sd = true; } return this._cambios(ahoraS, sen.t_ms); }
  /** Estado de un sensor. */
  uno(k, ahoraS) {
    const S = CAP_SENS[k], c = this.caja && this.caja.sensores ? this.caja.sensores[k === 'radio' ? '' : k] : null, edad = this.ult[k] != null ? ahoraS - this.ult[k] : null;
    const enlaceVivo = this.ultT != null && ahoraS - this.ultT < this.plazoS;
    const T = this.tiempos[k] || [], hz = T.length > 1 && ahoraS - T[T.length - 1] < this.plazoS ? (T.length - 1) / Math.max(0.5, T[T.length - 1] - T[0]) : 0;
    let estado, porque;
    if (k === 'radio') { estado = this.ultT == null ? 'desconocido' : enlaceVivo ? 'ok' : 'sin_datos'; porque = this.ultT == null ? 'aún no ha llegado nada' : ''; }
    else if (c) { // lo dice la caja
      estado = c.estado === 'ok' ? 'ok' : c.estado === 'fallo' ? 'fallos' : c.estado === 'sin' ? 'sin_datos' : 'no';
      porque = estado === 'no' ? 'la caja no lo detecta al arrancar' : estado === 'fallos' ? `la caja lo marca con fallos (${c.errores} errores)` : '';
      if (estado === 'ok' && S.campos.length && enlaceVivo && this.vistos[k] && edad > this.plazoS) { estado = 'sin_datos'; porque = `sus datos no llegan desde hace ${Math.round(edad)} s`; }
    } else if (!this.vistos[k]) { estado = this.n >= 3 ? 'no' : 'desconocido'; porque = this.n >= 3 ? 'no llega ningún dato suyo (deducido: la caja no manda su estado)' : 'esperando datos'; }
    else if (enlaceVivo && edad > this.plazoS) { estado = 'fallos'; porque = `dejó de dar datos hace ${Math.round(edad)} s (el resto sigue llegando)`; }
    else { estado = enlaceVivo ? 'ok' : 'sin_datos'; porque = enlaceVivo ? '' : 'no llega nada por radio'; }
    const d = this.ultDatos[k] || {}, det = {};
    if (c && c.dir) det.dir = c.dir; if (c && c.errores) det.errores = c.errores; if (c && c.edad_s != null) det.edad_caja_s = c.edad_s;
    if (k === 'gps') Object.assign(det, { fix: d.fix ?? this.caja?.fix ?? null, sats: d.sats ?? this.caja?.sats ?? null, hacc: d.hacc ?? null });
    if (k === 'radio' && this.ultPaq) { const tot = this.seqUlt != null && this.n ? this.n + this.perdidos : 0; Object.assign(det, { rssi: this.ultPaq.rssi ?? null, snr: this.ultPaq.snr ?? null, perdidos_pct: tot ? sgR(this.perdidos / tot * 100, 1) : null }); }
    const ultimo = k === 'gps' ? d.lat != null ? `${sgR(d.lat, 5)}, ${sgR(d.lon, 5)} · ${sgR(d.gs, 1)} m/s` : null : k === 'imu' ? (d.pitch != null ? `θ ${sgR(d.pitch, 1)}° φ ${sgR(d.roll, 1)}°` : null) : k === 'baro' ? (d.alt != null ? `${sgR(d.alt, 1)} m · v_z ${sgR(d.vz, 2)} m/s` : null) : k === 'mag' ? (d.hdg != null ? `${sgR(d.hdg, 0)}°` : null) : k === 'ina' ? (d.ibat != null ? `${sgR(d.vbat, 2)} V · ${sgR(d.ibat, 1)} A` : null) : k === 'rc' ? (d.thr != null ? `${d.thr} %` : null) : k === 'pilas' ? (d.vpil != null ? `${sgR(d.vpil, 2)} V` : this.caja?.vpil != null ? `${sgR(this.caja.vpil, 2)} V` : null) : null;
    return { k, t: S.t, estado, porque, hz: sgR(hz, 1), edad_s: edad == null ? null : sgR(edad, 1), ultimo, detalle: det, sin: S.sin, i2c: S.i2c || '' };
  }
  /** Todos los sensores, y la lista de los presentes (ok o con fallos). */
  todos(ahoraS) {
    const L = SENSORES.map(S => this.uno(S.k, ahoraS));
    const presentes = L.filter(x => x.estado === 'ok' || x.estado === 'fallos' || x.estado === 'sin_datos').map(x => x.k);
    const funcionan = L.filter(x => x.estado === 'ok').map(x => x.k);
    return { lista: L, presentes, funcionan, deCaja: !!this.caja, firmware: this.caja ? this.caja.firmware : null, fallos: this.fallos.slice() };
  }
  /** Sensores que estaban funcionando y han dejado de hacerlo (para avisar). */
  _cambios(ahoraS, t_ms) {
    const out = [];
    // Si no llega nada por radio no es que fallen los sensores: es el enlace (o la caja apagada). No se avisa.
    if (this.ultT == null || ahoraS - this.ultT >= this.plazoS) { for (const S of SENSORES) if (this.antes[S.k] === 'ok' && S.k !== 'radio') this.antes[S.k] = 'pausa'; return out; }
    for (const S of SENSORES) {
      const e = this.uno(S.k, ahoraS).estado, a = this.antes[S.k];
      if ((a === 'ok') && (e === 'fallos' || e === 'sin_datos') && S.k !== 'radio') { const f = { k: S.k, t: S.t, estado: e, t_ms: t_ms ?? null }; this.fallos.push(f); out.push(f); }
      this.antes[S.k] = e;
    }
    return out;
  }
  /** Llamar cada segundo (para detectar los que dejan de llegar aunque no lleguen paquetes de ese sensor). */
  revisar(ahoraS) { return this._cambios(ahoraS, this.ultPaq ? this.ultPaq.t_ms : null); }
}

/**
 * DISPERSIÓN de una referencia promediada: si las muestras varían mucho, el promedio no representa nada
 * (el avión se movía, el GPS aún no había convergido, ráfagas en el barómetro…) y se recomienda fijarla a mano.
 * Umbrales en un único sitio (explicados en la ficha «Referencias en tierra» de la web):
 *  - sd: desviación típica de las muestras; rango: máx − mín; deriva: cambio de la recta ajustada a lo largo
 *    de la ventana (tendencia, no ruido); hacc: precisión horizontal media que da el propio GPS.
 *  - Altura con GPS: el u-blox M10 tiene σ_vertical ≈ 1–2 m quieto con cielo despejado: aviso por encima de 2 m,
 *    peligro por encima de 4 m o 10 m de rango (eso es un salto o un fijo malo). Una deriva de 1 m en 10–20 s
 *    indica que aún converge. Con barómetro (BMP/MS5611, ruido ≈ 0,1–0,2 m) los umbrales son 4 veces menores.
 *  - Casa: σ horizontal (distancia RMS al centro) > 2 m aviso, > 5 m peligro; hAcc medio > 3 m aviso.
 *  - Ángulos (rumbo de pista): estadística circular (σ = √(−2·ln R̄), R̄ = longitud media del vector unitario):
 *    aviso > 10°, peligro > 25°.
 *  - Cabeceo/alabeo de reposo: en el suelo no deben moverse; > 0,5° aviso, > 1,5° peligro (alguien lo tocaba).
 *  - Sesgo del giróscopo: > 0,2 °/s aviso (> 0,5 °/s peligro); corriente con motor parado: > 0,1 A aviso
 *    (> 0,3 A peligro); presión: > 0,3 hPa aviso (≈ 2,5 m), > 0,8 hPa peligro.
 */
export const UMBRALES_REF = {
  alt0_gps: { aviso: { sd: 2, deriva: 1 }, peligro: { sd: 4, rango: 10 } },
  alt0_baro: { aviso: { sd: 0.5, deriva: 0.5 }, peligro: { sd: 1.5, rango: 4 } },
  casa: { aviso: { sd: 2, hacc: 3 }, peligro: { sd: 5, hacc: 8 } },
  rumbo_pista: { aviso: { sd: 10 }, peligro: { sd: 25 } },
  actitud: { aviso: { sd: 0.5 }, peligro: { sd: 1.5 } },
  giro: { aviso: { sd: 0.2 }, peligro: { sd: 0.5 } },
  ibat0: { aviso: { sd: 0.1 }, peligro: { sd: 0.3 } },
  qfe: { aviso: { sd: 0.3 }, peligro: { sd: 0.8 } },
};
const SG_NOMBRE_ESTAD = { sd: 'σ', rango: 'rango', deriva: 'deriva', hacc: 'hAcc medio' };

/** Estadística de unas muestras (t en s): σ, rango, deriva (pendiente × duración) y hasta 40 muestras para la mini-gráfica. */
export function dispersion(v, t = null) {
  const n = v.length; if (!n) return { n: 0 };
  const m = sgMedia(v), sd = n > 1 ? sgDesv(v) : 0, rango = Math.max(...v) - Math.min(...v);
  let deriva = 0;
  if (t && n > 2) { const mt = sgMedia(t); let a = 0, b = 0; for (let i = 0; i < n; i++) { a += (t[i] - mt) * (v[i] - m); b += (t[i] - mt) ** 2; } if (b > 0) deriva = a / b * (t[n - 1] - t[0]); }
  const paso = Math.max(1, Math.ceil(n / 40));
  return { sd: sgR(sd, 3), rango: sgR(rango, 3), deriva: sgR(deriva, 3), n, muestras: v.filter((_, i) => i % paso === 0).map(x => sgR(x, 3)) };
}
/** Lo mismo para ángulos (°): media y σ circulares; muestras como desviación respecto a la media (−180…180). */
export function dispersionAngular(a) {
  const n = a.length; if (!n) return { n: 0 };
  let sx = 0, sy = 0; for (const x of a) { sx += Math.sin(x * SG_D2R); sy += Math.cos(x * SG_D2R); }
  const Rb = Math.min(1, Math.hypot(sx, sy) / n), media = ((Math.atan2(sx, sy) * SG_R2D) + 360) % 360;
  const dif = a.map(x => ((x - media + 540) % 360) - 180);
  const paso = Math.max(1, Math.ceil(n / 40));
  return { media: sgR(media, 1), sd: sgR(Rb > 0 ? Math.sqrt(-2 * Math.log(Rb)) * SG_R2D : 180, 2), rango: sgR(Math.max(...dif) - Math.min(...dif), 1), n, muestras: dif.filter((_, i) => i % paso === 0).map(x => sgR(x, 2)) };
}
/** Nivel de una calidad: 'ok' | 'aviso' | 'peligro', con el texto de por qué. */
export function nivelDispersion(k, c) {
  if (!c) return { nivel: 'ok', motivos: [] };
  const U = UMBRALES_REF[k === 'alt0' ? (c.fuente === 'barómetro' ? 'alt0_baro' : 'alt0_gps') : k === 'iw' ? 'actitud' : k];
  if (!U) return { nivel: 'ok', motivos: [] };
  const pasa = lim => Object.entries(lim).filter(([e, x]) => sgFin(c[e]) && Math.abs(c[e]) > x).map(([e, x]) => `${SG_NOMBRE_ESTAD[e]} ${String(sgR(Math.abs(c[e]), 2)).replace('.', ',')} > ${String(x).replace('.', ',')}`);
  const p = pasa(U.peligro); if (p.length) return { nivel: 'peligro', motivos: p };
  const a = pasa(U.aviso); return a.length ? { nivel: 'aviso', motivos: a } : { nivel: 'ok', motivos: [] };
}
const sgConNivel = (k, c) => { const nv = nivelDispersion(k, c); return { ...c, nivel: nv.nivel, motivos: nv.motivos }; };


/**
 * Botonera de eventos del modo MANUAL. El ayudante solo marca el COMIENZO de cada maniobra: la maniobra en curso
 * termina cuando se marca otra (tramos contiguos, sin huecos ni solapes). «Vuelo normal» cierra la anterior sin
 * empezar ninguna maniobra especial. Despegue y Aterrizaje son eventos; el aterrizaje cierra el tramo en curso.
 */
export const ETIQUETAS_MARCA = ['Despegue', 'Motor parado / Planeo', 'Círculo izq.', 'Círculo der.', 'Pasada a favor', 'Pasada en contra', 'Pérdida', 'Otro', 'Vuelo normal', 'Aterrizaje'];
/** Eventos que son un instante (no abren tramo). */
export const MARCA_INSTANTE = ['Despegue', 'Aterrizaje'];
export const VUELO_NORMAL = 'Vuelo normal';
/** Texto para la IA: modo de los eventos y origen de cada uno. */
export function notaEventos(modo, marcas) {
  const M = marcas || [];
  if (modo !== 'manual') return 'Eventos en modo AUTOMÁTICO: las maniobras las detectó el sistema.' + (M.length ? ` Hay además ${M.length} eventos apuntados a mano.` : '');
  const o = n => M.filter(x => (x.origen || 'manual') === n).length;
  return `Eventos en modo MANUAL: las maniobras las apuntó el ayudante en tierra (${o('manual')} a mano, ${o('sugerencia')} sugerencias del sistema aceptadas); el análisis delimita las maniobras con ellos.`;
}
/**
 * Tramos de los eventos manuales: cada maniobra (o «Vuelo normal») va desde su marca hasta la marca siguiente que
 * no sea «Despegue» (otra maniobra, «Vuelo normal» o «Aterrizaje»): [inicio, inicio de la siguiente).
 * El último queda abierto (fin_ms null): el análisis lo cierra en el aterrizaje o en el último dato.
 * @param {{t_ms:number, etiqueta:string}[]} marcas
 */
export function tramosMarcados(marcas) {
  const M = (marcas || []).filter(m => sgFin(m.t_ms)).slice().sort((a, b) => a.t_ms - b.t_ms), out = [];
  M.forEach((m, i) => {
    if (MARCA_INSTANTE.includes(m.etiqueta)) return;
    const sig = M.slice(i + 1).find(x => x.etiqueta !== 'Despegue');
    out.push({ ...m, ini_ms: m.t_ms, fin_ms: sig ? sig.t_ms : null, fin_como: sig ? (sig.etiqueta === 'Aterrizaje' ? 'aterrizaje' : 'siguiente marca') : 'abierta', maniobra: m.etiqueta !== VUELO_NORMAL });
  });
  return out;
}
/** La maniobra abierta ahora (la última sin «Fin»), o null. */
export function maniobraAbierta(marcas) { const T = tramosMarcados(marcas); const u = T[T.length - 1]; return u && u.fin_ms == null ? u : null; }

/**
 * Las referencias, cada una INDEPENDIENTE: se toma del sensor, se escribe a mano o se fija sola (interruptor «auto»
 * por fila), y tiene su propio historial para deshacer.
 *  sensor: lo que hace falta para tomarla de los datos; auto: interruptor por defecto; rango: validación a mano.
 */
export const REFERENCIAS = [
  { k: 'alt0', t: 'Altura del suelo (altura 0)', u: 'm', d: 2, sensor: 'altura', auto: true, rango: [-500, 5000], para: 'la altura de todo el vuelo se cuenta desde aquí' },
  { k: 'casa', t: 'Posición de casa', u: '°', d: 7, sensor: 'gps', auto: true, para: 'distancias y centro del mapa' },
  { k: 't0', t: 'Hora 0 del vuelo', u: '', d: 0, sensor: 'reloj', auto: true, para: 'tiempos de los eventos (T+)' },
  { k: 'rumbo_pista', t: 'Rumbo de la pista', u: '°', d: 0, sensor: 'despegue', auto: true, rango: [0, 360], para: 'viento cruzado y pasadas (auto: el del primer despegue)' },
  { k: 'actitud', t: 'Cabeceo y alabeo de reposo', u: '°', d: 2, sensor: 'imu', auto: false, rango: [-30, 30], para: 'ángulo de ataque' },
  { k: 'iw', t: 'Ángulo de la cuerda (para i_w)', u: '°', d: 2, sensor: 'imu', auto: false, rango: [-15, 15], para: 'i_w = ángulo de la cuerda medido − cabeceo de reposo' },
  { k: 'giro', t: 'Sesgo del giróscopo', u: '°/s', d: 2, sensor: 'imu', auto: false, rango: [-20, 20], para: 'actitud sin deriva (la caja lo resta a bordo al arrancar)' },
  { k: 'ibat0', t: 'Cero de corriente (motor parado)', u: 'A', d: 3, sensor: 'ina219', auto: false, rango: [-5, 5], para: 'corriente y mAh' },
  { k: 'qfe', t: 'Presión de referencia (QFE)', u: 'hPa', d: 1, sensor: 'baro', auto: false, rango: [850, 1100], para: 'altura barométrica sobre el campo' },
];
const SG_REF = Object.fromEntries(REFERENCIAS.map(r => [r.k, r]));

/** Estado vacío: ninguna referencia fijada, interruptores «auto» por defecto. */
export function refsVacias() {
  return { items: {}, auto: Object.fromEntries(REFERENCIAS.map(r => [r.k, r.auto])), historial: {}, congeladas: false };
}

/**
 * Comprueba un valor escrito a mano y lo normaliza.
 * casa: [lat, lon] o «36.5296, -6.2156»; t0: t_ms del avión (número) o {hora:'HH:MM[:SS]' | ISO}; actitud: [cabeceo, alabeo].
 * @returns {{ok:true, valor:any} | {ok:false, error:string}}
 */
export function validarRef(k, v) {
  const R = SG_REF[k]; if (!R) return { ok: false, error: `Referencia desconocida: ${k}` };
  const num = x => (typeof x === 'string' ? parseFloat(x.replace(',', '.')) : x);
  if (k === 'casa') {
    let a = Array.isArray(v) ? v : String(v ?? '').split(/[;\s]+|,\s+/).filter(Boolean);
    if (a.length !== 2) return { ok: false, error: 'Escribe latitud y longitud en grados decimales, p. ej. «36.52960, -6.21560».' };
    const [la, lo] = a.map(num);
    if (!sgFin(la) || la < -90 || la > 90) return { ok: false, error: 'Latitud entre −90 y 90°.' };
    if (!sgFin(lo) || lo < -180 || lo > 180) return { ok: false, error: 'Longitud entre −180 y 180°.' };
    return { ok: true, valor: [sgR(la, 7), sgR(lo, 7)] };
  }
  if (k === 't0') {
    if (sgFin(num(v)) && num(v) >= 0) return { ok: true, valor: Math.round(num(v)) };
    if (v && typeof v === 'object' && v.hora) { const d = new Date(v.hora); if (!isNaN(d)) return { ok: true, valor: null, hora: d.toISOString() }; }
    return { ok: false, error: 'Hora 0: «ahora» o una hora concreta.' };
  }
  if (k === 'actitud') {
    const a = (Array.isArray(v) ? v : String(v ?? '').split(/[;\s]+|,\s+/).filter(Boolean)).map(num);
    if (a.length !== 2 || !a.every(x => sgFin(x) && x >= R.rango[0] && x <= R.rango[1])) return { ok: false, error: `Cabeceo y alabeo en grados, entre ${R.rango[0]} y ${R.rango[1]}.` };
    return { ok: true, valor: a.map(x => sgR(x, R.d)) };
  }
  const x = num(v);
  if (!sgFin(x)) return { ok: false, error: `Escribe un número (${R.u}).` };
  if (k === 'rumbo_pista' && x === 360) return { ok: true, valor: 0 };
  if (R.rango && (x < R.rango[0] || x > R.rango[1] || (k === 'rumbo_pista' && x >= 360))) return { ok: false, error: `${R.t}: entre ${R.rango[0]} y ${R.rango[1]}${R.u ? ' ' + R.u : ''}.` };
  return { ok: true, valor: sgR(x, R.d) };
}

const sgCopia = e => JSON.parse(JSON.stringify(e || refsVacias()));
/**
 * Fija UNA referencia (guarda la anterior en su historial). origen: 'manual' | 'sensor' | 'auto'.
 * Fijarla a mano apaga su «auto» hasta que se vuelva a encender.
 * @returns {object} estado nuevo
 */
export function fijarRef(estado, k, { valor, origen = 'manual', calidad = null, hora = null, ahora = new Date().toISOString(), extra = null }) {
  const e = sgCopia(estado); if (!SG_REF[k]) return e;
  const h = (e.historial[k] ||= []); h.push(e.items[k] ?? null); if (h.length > 10) h.shift();
  e.items[k] = { valor, origen, cuando: ahora, ...(hora ? { hora } : {}), ...(calidad ? { calidad } : {}), ...(extra || {}) };
  if (calidad && calidad.nivel === 'peligro' && origen !== 'manual') e.items[k].aceptadaConDispersion = true;
  if (e.revisar) delete e.revisar[k];
  if (origen === 'manual') e.auto[k] = false;
  return e;
}
/** Deshace el último cambio de UNA referencia. */
export function deshacerRef(estado, k) {
  const e = sgCopia(estado), h = e.historial[k] || [];
  if (!h.length) return e;
  const prev = h.pop(); if (prev) e.items[k] = prev; else delete e.items[k];
  return e;
}
/** Quita UNA referencia (sin corrección: «Restablecer»). Se puede deshacer. */
export function restablecerRef(estado, k) {
  const e = sgCopia(estado); if (!(k in e.items)) return e;
  (e.historial[k] ||= []).push(e.items[k]); delete e.items[k];
  return e;
}
/** Enciende o apaga el automático de UNA referencia. */
export function autoRef(estado, k, activo) { const e = sgCopia(estado); if (SG_REF[k]) e.auto[k] = !!activo; return e; }
/** Valor numérico de la altura del suelo (o 0). */
export const alt0De = e => (e && e.items && e.items.alt0 && sgFin(e.items.alt0.valor) ? e.items.alt0.valor : null);
/** Resumen corto para la cabecera: «fijadas (auto, 12:41)», «3 de 4…» o «sin fijar». */
export function resumenRefs(e, fmtHora = iso => new Date(iso).toTimeString().slice(0, 5)) {
  const I = e && e.items ? Object.entries(e.items).filter(([, v]) => v) : [];
  const rev = e && e.revisar ? Object.keys(e.revisar) : [], dudosas = I.filter(([, v]) => v.aceptadaConDispersion || v.calidad?.nivel === 'peligro').map(([k]) => k);
  if (rev.length || dudosas.length) return { fijadas: I.length, texto: 'revisar', revisar: [...rev, ...dudosas] };
  if (!I.length) return { fijadas: 0, texto: 'sin fijar' };
  const u = I.map(([, v]) => v).sort((a, b) => String(b.cuando).localeCompare(String(a.cuando)))[0];
  const orig = [...new Set(I.map(([, v]) => v.origen))].join('+');
  const basicas = ['alt0', 'casa'].every(k => e.items[k]);
  return { fijadas: I.length, texto: `${basicas ? 'fijadas' : 'algunas fijadas'} (${orig}, ${fmtHora(u.cuando)})` };
}

/**
 * Referencias con los paquetes de los últimos «segundos» (el avión quieto en el suelo).
 * @param {object[]} P paquetes ya parseados (t_ms, alt, lat, lon, gs, pitch, roll, ibat, thr, hacc, sats…)
 * @param {{segundos?:number, cuerda_deg?:number, hora?:string}} o
 * @returns {{items:Record<string, object>, quieto:boolean, gs_max:number|null, n:number, s:number}}
 */
export function calcularReferencias(P, o = {}) {
  const seg = o.segundos ?? 10;
  const ult = P.length ? P[P.length - 1] : null;
  const V = ult ? P.filter(p => sgFin(p.t_ms) && p.t_ms >= ult.t_ms - seg * 1000) : [];
  const s = V.length > 1 ? (V[V.length - 1].t_ms - V[0].t_ms) / 1000 : 0;
  const gsMax = Math.max(0, ...V.map(p => p.gs).filter(sgFin));
  const items = {};
  const no = motivo => ({ disponible: false, motivo });
  // Altura 0: media de la altura (barómetro si lo hay; si no, la del GPS)
  const tDe = W => W.map(p => (p.t_ms - V[0].t_ms) / 1000);
  { const W = V.filter(p => sgFin(p.alt)), A = W.map(p => p.alt), baro = V.some(p => sgFin(p.vz) && !p.vzDeGps); // la web copia la v_z del GPS en «vz» (y lo marca)
    items.alt0 = A.length >= 3 ? sgConNivel('alt0', { disponible: true, valor: sgR(sgMedia(A), 2), ...dispersion(A, tDe(W)), s: sgR(s, 1), fuente: baro ? 'barómetro' : 'GPS' }) : no('sin altura (¿sin fijo GPS?)'); }
  { const G = V.filter(sgConGPS);
    if (G.length >= 3) {
      const la = sgMedia(G.map(p => p.lat)), lo = sgMedia(G.map(p => p.lon));
      const d = G.map(p => Math.hypot(...sgENU(la, lo, p.lat, p.lon)));
      const hacc = sgMediana(G.map(p => p.hacc).filter(sgFin)), sats = sgMediana(G.map(p => p.sats).filter(sgFin));
      const haccM = sgMedia(G.map(p => p.hacc).filter(sgFin)), tG = tDe(G);
      const de = dispersion(d, tG), dE = dispersion(G.map(p => sgENU(la, lo, p.lat, p.lon)[0]), tG), dN = dispersion(G.map(p => sgENU(la, lo, p.lat, p.lon)[1]), tG);
      items.casa = sgConNivel('casa', { disponible: true, valor: [sgR(la, 7), sgR(lo, 7)], sd: sgR(Math.sqrt(sgMedia(d.map(x => x * x))), 2), rango: sgR(2 * Math.max(...d), 2), deriva: sgR(Math.hypot(dE.deriva || 0, dN.deriva || 0), 2), n: G.length, s: sgR(s, 1), hacc: sgR(sgFin(haccM) ? haccM : hacc, 1), sats: sgFin(sats) ? sats : null, muestras: de.muestras });
    } else items.casa = no('sin fijo GPS'); }
  items.t0 = ult ? { disponible: true, valor: ult.t_ms, hora: o.hora || new Date().toISOString(), n: 1 } : no('sin datos');
  { const Pi = V.map(p => p.pitch).filter(sgFin), Ro = V.map(p => p.roll).filter(sgFin);
    if (Pi.length >= 3) { const p0 = sgMedia(Pi), dp = dispersion(Pi), dr = dispersion(Ro); items.actitud = sgConNivel('actitud', { disponible: true, valor: [sgR(p0, 2), sgR(sgMedia(Ro), 2)], sd: sgR(Math.max(dp.sd || 0, dr.sd || 0), 2), rango: sgR(Math.max(dp.rango || 0, dr.rango || 0), 2), n: Pi.length, s: sgR(s, 1), muestras: dp.muestras, iw: sgFin(o.cuerda_deg) ? sgR(o.cuerda_deg - p0, 2) : null }); }
    else items.actitud = no('sin IMU (cabeceo y alabeo no llegan)'); }
  items.iw = items.actitud.disponible && sgFin(o.cuerda_deg) ? { disponible: true, valor: sgR(o.cuerda_deg, 2), iw: items.actitud.iw, n: items.actitud.n } : no(items.actitud.disponible ? 'mide el ángulo de la cuerda y escríbelo' : 'sin IMU (i_w = cuerda − cabeceo de reposo)');
  { const Pp = V.map(p => p.p_hpa).filter(sgFin);
    items.qfe = Pp.length >= 3 ? sgConNivel('qfe', { disponible: true, valor: sgR(sgMedia(Pp), 2), ...dispersion(Pp), s: sgR(s, 1) }) : no('sin barómetro (o la caja no manda la presión)'); }
  items.giro = no(V.some(p => sgFin(p.pitch)) ? 'se calculan a bordo al arrancar (la caja los resta sola)' : 'sin IMU');
  { const I = V.filter(p => sgFin(p.ibat) && (!sgFin(p.thr) || p.thr < 5)).map(p => p.ibat);
    items.ibat0 = I.length >= 3 ? sgConNivel('ibat0', { disponible: true, valor: sgR(sgMedia(I), 3), ...dispersion(I), s: sgR(s, 1) }) : no(V.some(p => sgFin(p.ibat)) ? 'motor en marcha' : 'sin sensor de corriente (INA219)'); }
  items.rumbo_pista = no('se toma sola en el primer despegue (o escríbela a mano)');
  return { items, quieto: gsMax < 0.5, gs_max: V.length ? sgR(gsMax, 2) : null, n: V.length, s: sgR(s, 1) };
}

/** Pasa el resultado de calcularReferencias a {valor, calidad} de UNA referencia (para fijarRef). */
export function desdeSensor(calc, k) {
  const it = calc && calc.items && calc.items[k]; if (!it || !it.disponible) return null;
  const { disponible, valor, hora, ...cal } = it;
  return { valor, hora: k === 't0' ? (hora || null) : null, calidad: cal };
}
/** Aplica las referencias calculadas a las filas que tienen el «auto» encendido. @returns {{estado:object, fijadas:string[]}} */
export function aplicarAuto(estado, calc, ahora = new Date().toISOString()) {
  let e = estado || refsVacias(); const fijadas = [], rechazadas = [];
  for (const k of Object.keys(e.auto)) {
    if (!e.auto[k] || k === 'rumbo_pista') continue;
    const d = desdeSensor(calc, k); if (!d) continue;
    // Con dispersión peligrosa NO se aplica en silencio: se deja la anterior y se pide revisar.
    if (d.calidad && d.calidad.nivel === 'peligro') { e = marcarRevisar(e, k, { ...d.calidad, valor: d.valor }, ahora); rechazadas.push(k); continue; }
    e = fijarRef(e, k, { ...d, origen: 'auto', ahora }); fijadas.push(k);
  }
  return { estado: e, fijadas, rechazadas };
}
/** Apunta que una referencia automática se descartó por dispersión (la cabecera dirá «revisar»). */
export function marcarRevisar(estado, k, calidad, ahora = new Date().toISOString()) { const e = sgCopia(estado); (e.revisar ||= {})[k] = { calidad, cuando: ahora }; return e; }
/** Quita el «revisar» de una referencia (al fijarla o al descartarlo el usuario). */
export function quitarRevisar(estado, k) { const e = sgCopia(estado); if (e.revisar) delete e.revisar[k]; return e; }
/** Texto para la IA y los informes sobre las referencias dudosas. */
export function notaReferencias(refs) {
  if (!refs || !refs.items) return '';
  const L = [];
  for (const [k, v] of Object.entries(refs.items)) {
    if (!v) continue; const R = SG_REF[k]; const c = v.calidad || {};
    if (v.aceptadaConDispersion || c.nivel === 'peligro' || c.nivel === 'aviso')
      L.push(`${R ? R.t : k}: ${v.aceptadaConDispersion ? 'ACEPTADA CON DISPERSIÓN ALTA' : c.nivel === 'peligro' ? 'dispersión peligrosa' : 'dispersión algo alta'} (${(c.motivos || []).join(', ') || `σ ${c.sd}`}, ${c.n || '?'} muestras en ${c.s ?? '?'} s, origen ${v.origen})`);
  }
  for (const [k, x] of Object.entries(refs.revisar || {})) L.push(`${SG_REF[k] ? SG_REF[k].t : k}: el automático se DESCARTÓ por dispersión (${(x.calidad?.motivos || []).join(', ')}); se usó la referencia anterior o ninguna`);
  return L.length ? 'Referencias en tierra con problemas (menciónalo en el resumen y la revisión, y cuánto puede afectar a los resultados): ' + L.join('; ') + '.' : '';
}

/** Rumbo de la pista con la carrera del despegue: mediana del curso con 3 m/s < v < 12 m/s antes de despegar. */
export function rumboDespegue(P) { const r = rumboDespegueCalidad(P); return r ? r.valor : null; }
/** El rumbo de la pista con su calidad (dispersión circular de los cursos de la carrera). */
export function rumboDespegueCalidad(P) {
  const C = P.filter(p => sgFin(p.crs) && sgFin(p.gs) && p.gs > 3 && p.gs < 12).slice(-8).map(p => p.crs);
  if (C.length < 2) return null;
  const d = dispersionAngular(C);
  return { valor: sgR(d.media, 0) % 360, calidad: sgConNivel('rumbo_pista', { ...d, de: 'carrera del despegue' }) };
}

/**
 * Fijación AUTOMÁTICA: con fijo GPS bueno (hAcc < 3 m, ≥ 8 satélites) y el avión quieto (< 0,5 m/s)
 * durante «quietoS» segundos seguidos, devuelve las referencias (una vez por cada estancia en el suelo).
 * Sin GPS (caja con barómetro y sin fijo) no se fija sola: hay que usar el botón.
 */
export class ReferenciasAuto {
  constructor(o = {}) { this.o = { quietoS: 25, haccMax: 3, satsMin: 8, vQuieto: 0.5, ventanaS: 10, ...o }; this.P = []; this.desde = null; this.hecho = false; }
  /** Después de aterrizar se permite otra fijación automática (para el siguiente vuelo). */
  rearmar() { this.hecho = false; this.desde = null; }
  /** @param {object} p paquete @param {boolean} enAire @returns {null|object} referencias (calcularReferencias) */
  añadir(p, enAire = false) {
    if (!p || !sgFin(p.t_ms)) return null;
    if (enAire) { this.desde = null; this.P = []; return null; }
    this.P.push(p); while (this.P.length && p.t_ms - this.P[0].t_ms > (this.o.ventanaS + 2) * 1000) this.P.shift();
    const bueno = sgConGPS(p) && sgFin(p.hacc) && p.hacc < this.o.haccMax && (p.sats ?? 0) >= this.o.satsMin && sgFin(p.gs) && p.gs < this.o.vQuieto;
    if (!bueno) { this.desde = null; return null; }
    if (this.desde == null) this.desde = p.t_ms;
    if (this.hecho || p.t_ms - this.desde < this.o.quietoS * 1000) return null;
    this.hecho = true;
    return calcularReferencias(this.P, { segundos: this.o.ventanaS });
  }
  /** Segundos que lleva quieto con fijo bueno (para enseñarlo). */
  quietoDesde(p) { return this.desde != null && p ? (p.t_ms - this.desde) / 1000 : 0; }
}

/** Sensores presentes deducidos de los campos que llegan con valor (datos antiguos o sin paquete de estado). */
export function presentesEn(P) {
  const E = new EstadoSensores(); let t = 0; for (const p of P) E.añadir(p, (t += 0.001));
  return SENSORES.filter(S => E.vistos[S.k]).map(S => S.k);
}

/**
 * Análisis del vuelo con lo recibido por radio (sirve sin SD), con los sensores que haya: cada resultado dice
 * con qué se ha calculado (out.calculos) y lo que no se puede calcular queda en null con «necesita: …».
 * @param {object[]} P paquetes del vuelo (con unos segundos antes del despegue)
 * @param {object} o
 * @param {number} [o.alt0=0]          altura del suelo (referencia fijada o la de salida)
 * @param {number} [o.masa_kg]         del avión elegido
 * @param {number} [o.superficie_m2]
 * @param {{v:number, desde_deg:number}} [o.viento]  medido (círculo o brújula); sin él, V aire ≈ V suelo
 * @param {number} [o.rho=1.225]       densidad del aire (de la meteo si se sabe)
 * @param {{t_ms:number, etiqueta:string, nota?:string}[]} [o.marcas] marcas del ayudante en tierra
 */
export function analizarVuelo(P, o = {}) {
  const alt0 = sgFin(o.alt0) ? o.alt0 : 0, rho = sgFin(o.rho) ? o.rho : 1.225, W = o.viento && sgFin(o.viento.v) ? o.viento : null;
  const hay = new Set(o.sensores || presentesEn(P)), baro = hay.has('baro');
  // v_z: barómetro y GPS ponderados por su varianza (σ ≈ 0,3 y 0,2 m/s) si están los dos; si no, el que haya
  const Q = P.filter(p => sgFin(p.t_ms)).map(p => { const vb = sgFin(p.vz) && !p.vzDeGps ? p.vz : NaN, vg = sgFin(p.vz_gps) ? p.vz_gps : NaN;
    return { ...p, h: sgFin(p.alt) ? p.alt - alt0 : NaN, w: sgFin(vb) && sgFin(vg) ? (vb / 0.09 + vg / 0.04) / (1 / 0.09 + 1 / 0.04) : sgFin(vb) ? vb : vg }; });
  for (const p of Q) p.va = sgVAire(p.gs, p.crs, W);
  const tt = p => p.t_ms / 1000;
  const calculos = capacidades(hay);
  const out = { sensores: [...hay], calculos, fuente_vz: calculos.vz.posible ? calculos.vz.como : 'sin dato', viento_usado: W ? { v: W.v, desde_deg: W.desde_deg } : null, rho, avisos: [] };
  for (const [k, c] of Object.entries(calculos)) if (!c.posible && ['posicion', 'planeo', 'perdida', 'aoa', 'energia'].includes(k)) out.avisos.push(`${CALCULOS[k].t}: no se puede calcular (${c.texto}).`);
  if (!W && hay.has('gps')) out.avisos.push('Sin viento medido: la velocidad del aire es la del suelo (haz un círculo completo para medir el viento).');
  if (Q.length < 5) { out.avisos.push('Muy pocos paquetes.'); return out; }
  // Despegue: altura > 1,5 m y subiendo, y que siga por encima de 1 m durante 3 s (el GPS tiene ±1 m de ruido)
  let iLO = -1;
  for (let i = 0; i < Q.length && iLO < 0; i++) {
    if (!(Q[i].h > 1.5) || !((Q[i].gs ?? 0) > 3)) continue;
    let ok = true; for (let j = i; j < Q.length && tt(Q[j]) - tt(Q[i]) < 3; j++) if (!(Q[j].h > 1)) { ok = false; break; }
    if (ok) iLO = i;
  }
  if (iLO < 0) iLO = Q.findIndex(p => (p.gs ?? 0) > 6);
  if (iLO > 0) while (iLO > 0 && (Q[iLO - 1].h > 0.8 || Q[iLO - 1].w > 0.5)) iLO--;
  let iRoll = -1; if (iLO > 0) for (let i = iLO; i >= 0; i--) if ((Q[i].gs ?? 0) < 1) { iRoll = i; break; }
  let iTD = -1; for (let i = Q.length - 1; i > Math.max(0, iLO); i--) if (Q[i].h > 1.5) { iTD = Math.min(Q.length - 1, i + 1); break; }
  out.t_despegue_s = iLO >= 0 ? sgR(tt(Q[iLO]) - tt(Q[0]), 1) : null;
  out.duracion_vuelo_s = iLO >= 0 && iTD > iLO ? sgR(tt(Q[iTD]) - tt(Q[iLO]), 1) : null;
  if (iLO > 0 && iRoll >= 0 && sgConGPS(Q[iRoll]) && sgConGPS(Q[iLO])) {
    out.dist_despegue_gps_m = sgR(Math.hypot(...sgENU(Q[iRoll].lat, Q[iRoll].lon, Q[iLO].lat, Q[iLO].lon)), 1);
    out.v_despegue_suelo_ms = sgR(Q[iLO].gs, 2); out.v_despegue_aire_ms = sgR(Q[iLO].va, 2);
    out.t_carrera_s = sgR(tt(Q[iLO]) - tt(Q[iRoll]), 1);
  }
  out.rumbo_despegue_deg = iLO > 0 ? rumboDespegue(Q.slice(Math.max(0, iRoll), iLO + 1)) : null;
  const A = iLO >= 0 && iTD > iLO ? Q.slice(iLO, iTD + 1) : Q;
  out.altura_max_m = sgR(Math.max(...A.map(p => p.h).filter(sgFin)), 1);
  out.vz_max_ms = sgR(Math.max(...A.map(p => p.w).filter(sgFin)), 2); out.vz_min_ms = sgR(Math.min(...A.map(p => p.w).filter(sgFin)), 2);
  if (!sgFin(out.altura_max_m)) out.altura_max_m = null; if (!sgFin(out.vz_max_ms)) { out.vz_max_ms = null; out.vz_min_ms = null; }
  // Marcas del ayudante (tiempo del avión) relativas al despegue
  const M = (o.marcas || []).filter(m => sgFin(m.t_ms)).sort((a, b) => a.t_ms - b.t_ms);
  const t0 = iLO >= 0 ? Q[iLO].t_ms : Q[0].t_ms;
  const TR = tramosMarcados(M);
  // el tramo que queda abierto se cierra en el aterrizaje (o en el último dato)
  const tFinVuelo = iTD > 0 ? Q[iTD].t_ms : Q[Q.length - 1].t_ms;
  for (const x of TR) if (x.fin_ms == null) { x.fin_ms = Math.max(x.ini_ms, tFinVuelo); x.fin_como = iTD > 0 ? 'aterrizaje detectado' : 'último dato'; }
  out.maniobras = M.map(m => { const tr = TR.find(x => x.t_ms === m.t_ms && x.etiqueta === m.etiqueta); return { t_s: sgR((m.t_ms - t0) / 1000, 1), etiqueta: m.etiqueta, nota: m.nota || '', origen: m.origen || 'manual', ...(tr ? { t_fin_s: sgR((tr.fin_ms - t0) / 1000, 1), fin: tr.fin_como } : {}) }; });
  const tramo = (a, b) => A.filter(p => p.t_ms >= a && p.t_ms <= b);
  // Planeos: los marcados (hasta la marca siguiente, máx. 30 s) o, si no hay marcas, tramos con v_z < −0,3 m/s
  // durante ≥ 6 s (y motor parado si se sabe). L/D = V aire horizontal / |v_z| (ángulo de planeo).
  const planeos = [];
  const medirPlaneo = (S, como, fiable = true) => {
    const v = S.filter(p => sgFin(p.va) && sgFin(p.w));
    if (v.length < 3) return;
    const va = sgMedia(v.map(p => p.va)), w = sgMedia(v.map(p => p.w));
    if (!(w < -0.1)) return;
    planeos.push({ t_ini_s: sgR((v[0].t_ms - t0) / 1000, 1), t_fin_s: sgR((v[v.length - 1].t_ms - t0) / 1000, 1), v_aire_ms: sgR(va, 2), vz_ms: sgR(w, 2), ld: sgR(va / -w, 1), gamma_deg: sgR(Math.atan2(w, va) * SG_R2D, 1), puntos: v.length, como, ...(fiable ? {} : { fiable: false }) });
  };
  const MP = M.filter(m => /planeo/i.test(m.etiqueta));
  // tramo marcado [inicio, inicio de la siguiente); se deja 1 s al principio para que el avión se estabilice
  if (MP.length) for (const m of TR.filter(x => /planeo/i.test(x.etiqueta))) medirPlaneo(tramo(m.ini_ms + 1000, m.fin_ms - 1), `marcado (hasta ${m.fin_como})`);
  else {
    let ini = -1;
    // Sin corriente ni acelerador no se sabe si el motor iba parado: lo detectado es un DESCENSO, no un planeo (su «L/D» no vale).
    const motorSabido = A.some(x => sgFin(x.ibat)) || A.some(x => sgFin(x.thr));
    for (let i = 0; i <= A.length; i++) {
      const motorParado = p => (sgFin(p.ibat) ? p.ibat < 1.0 : sgFin(p.thr) ? p.thr < 5 : true);
      const p = A[i], baja = p && p.w < -0.3 && motorParado(p) && (p.h > 3 || !sgFin(p.h));
      if (baja && ini < 0) ini = i;
      if (!baja && ini >= 0) { const S = A.slice(ini, i); if (S.length && tt(S[S.length - 1]) - tt(S[0]) >= 6) medirPlaneo(S.slice(1), A.some(x => sgFin(x.ibat)) ? 'automático (corriente < 1 A y bajando)' : A.some(x => sgFin(x.thr)) ? 'automático (acelerador < 5 % y bajando)' : 'descenso (v_z < −0,3 m/s ≥ 6 s; motor desconocido: puede no ser un planeo)', motorSabido); ini = -1; }
    }
  }
  out.planeos = planeos.slice(0, 12);
  const buenos = planeos.filter(p => p.fiable !== false);
  if (buenos.length) { const b = buenos.reduce((x, y) => (y.ld > x.ld ? y : x)); out.ld_max = b.ld; out.v_ld_max_ms = b.v_aire_ms; out.vz_planeo_min_ms = sgR(Math.max(...buenos.map(p => p.vz_ms)), 2); }
  else if (planeos.length) out.ld_nota = 'Sin datos del motor (acelerador o corriente) ni marcas de «Planeo»: los descensos detectados no sirven como L/D. Marca los planeos con el motor cortado.';
  // Pérdida: V aire mínima en cada tramo «Pérdida» (desde 3 s antes hasta 6 s después o la siguiente marca); si no hay marcas, la mínima del vuelo
  // con más de 5 m de altura (es una cota: el avión no tiene por qué haber entrado en pérdida).
  const MS = M.filter(m => /p[ée]rdida/i.test(m.etiqueta));
  let vs = NaN, comoVs = '';
  if (MS.length) { const vv = TR.filter(x => /p[ée]rdida/i.test(x.etiqueta)).map(m => Math.min(...tramo(m.ini_ms - 3000, Math.min(m.fin_ms, m.ini_ms + 6000)).map(p => p.va).filter(sgFin))).filter(sgFin); if (vv.length) { vs = sgMediana(vv); comoVs = `marcada (${vv.length})`; } }
  if (!sgFin(vs)) { const B = A.filter(p => p.h > 5 && sgFin(p.va)); if (B.length > 5) { vs = Math.min(...B.map(p => p.va)); comoVs = 'mínima del vuelo (cota: no se marcó la pérdida)'; } }
  out.v_perdida_ms = sgR(vs, 2); out.v_perdida_como = sgFin(vs) ? comoVs : null;
  if (sgFin(vs) && sgFin(o.masa_kg) && sgFin(o.superficie_m2) && o.superficie_m2 > 0) {
    out.cl_max = sgR(2 * o.masa_kg * SG_G / (rho * vs * vs * o.superficie_m2), 2);
    out.cl_max_formula = `C_Lmax = 2·m·g/(ρ·V²·S) = 2·${o.masa_kg}·9,81/(${sgR(rho, 3)}·${sgR(vs, 2)}²·${o.superficie_m2})`;
  } else if (sgFin(vs)) out.avisos.push('Para C_Lmax hace falta elegir el avión (masa y superficie alar).');
  // Enlace
  const seqs = P.map(p => p.seq).filter(sgFin);
  let perd = 0, hueco = 0; for (let i = 1; i < seqs.length; i++) { const g = seqs[i] - seqs[i - 1] - 1; if (g > 0 && g < 1000) perd += g; }
  for (let i = 1; i < Q.length; i++) hueco = Math.max(hueco, tt(Q[i]) - tt(Q[i - 1]));
  const esp = seqs.length ? seqs[seqs.length - 1] - seqs[0] + 1 : 0;
  out.enlace = { paquetes: P.length, perdidos_pct: sgR(esp ? perd / esp * 100 : NaN, 1), hz: sgR(Q.length > 1 ? (Q.length - 1) / (tt(Q[Q.length - 1]) - tt(Q[0])) : NaN, 2), hueco_max_s: sgR(hueco, 1) };
  return out;
}

// ------------------------------------------------------------------ simulador de la caja (sensores y fallos)
function sgRng(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
/**
 * SIMULADOR de la caja con los sensores elegidos: quita los campos de los sensores que no hay y, si se pide,
 * hace que uno FALLE en vuelo a los N s (sus campos dejan de llegar y la caja lo marca con fallos en su estado).
 * Devuelve los paquetes y las líneas de estado ($SEN) que mandaría la caja cada 5 s.
 * @param {object[]} live paquetes de simulate().live (cada 0,5 s, con todos los sensores)
 * @param {{sensores?:Record<string,boolean>, fallo?:{k:string, t_s:number}|null, previo_s?:number}} o
 */
export function simularCaja(live, o = {}) {
  const on = { imu: true, baro: true, gps: true, mag: true, ina: true, rc: true, sd: true, pilas: true, ...(o.sensores || {}) };
  const R = sgRng(433); const N = () => { let u, v, q; do { u = R() * 2 - 1; v = R() * 2 - 1; q = u * u + v * v; } while (!q || q >= 1); return u * Math.sqrt(-2 * Math.log(q) / q); };
  const previo = o.previo_s || 0, p0 = live[0], out = [];
  // con el avión quieto antes de empezar (para que se puedan fijar las referencias)
  for (let t = 0; t < previo; t += 0.5) out.push({ ...p0, t, gs: Math.abs(.06 * N()), crs: null, vz: .05 * N(), vz_gps: .05 * N(), alt: p0.alt + .2 * N(), lat: p0.lat + 2e-6 * N(), lon: p0.lon + 2e-6 * N(), thr: 0, ibat: .35, nz: 1, ax: 0 });
  live.forEach(p => out.push({ ...p, t: previo + p.t }));
  const vale = (k, t) => on[k] && !(o.fallo && o.fallo.k === k && t >= previo + o.fallo.t_s);
  for (const p of out) {
    const t = p.t;
    if (!vale('imu', t)) { p.pitch = p.roll = p.nz = p.ax = null; }
    if (!vale('gps', t)) { p.lat = p.lon = p.gs = p.crs = p.vz_gps = p.hacc = null; p.fix = 0; p.sats = 0; }
    if (!vale('mag', t)) p.hdg = null;
    if (!vale('ina', t)) { p.ibat = p.mah = p.vbat = null; }
    if (!vale('rc', t)) { p.thr = p.ele = null; }
    if (!vale('baro', t)) { p.vz = null; if (vale('gps', t)) p.alt = p.alt + 1.2 * N() + 0.02 * t; else p.alt = null; }
    if (!on.gps) { p.fix = null; p.sats = null; }
    p.vpil = on.pilas ? 4.45 - t * 0.00025 : null;
  }
  const estados = [];
  for (let t = 0; t <= out[out.length - 1].t; t += 5) {
    const S = {}; for (const k of ['imu', 'baro', 'gps', 'mag', 'ina', 'sd', 'pilas']) {
      const falla = o.fallo && o.fallo.k === k && t >= previo + o.fallo.t_s;
      S[k] = { estado: !on[k] ? 'no' : falla ? 'fallo' : 'ok', edad_s: !on[k] ? null : falla ? Math.min(25.5, t - previo - o.fallo.t_s) : 0.1, errores: falla ? Math.min(255, 5 + Math.round(t - previo - o.fallo.t_s)) : 0, dir: { imu: '0x68', baro: '0x76', mag: '0x0D', ina: '0x40' }[k] || '' };
    }
    estados.push({ t, linea: (seq, t_ms) => `$SEN,${seq},${t_ms},2.0,${on.pilas ? (4.45 - t * 0.00025).toFixed(2) : ''},${on.gps ? 3 : 0},${on.gps ? 13 : 0},` + Object.entries(S).map(([k, x]) => `${k}=${x.estado}/${x.edad_s == null ? '' : x.edad_s.toFixed(1)}/${x.errores}/${x.dir.replace('0x', '')}`).join(',') });
  }
  return { paquetes: out, estados };
}
