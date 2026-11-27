// Cálculo aeronáutico para la IA del asistente (y para quien quiera usarlo).
// Funciones puras, sin dependencias. Unidades SI salvo que el nombre diga otra cosa.
// La IA las usa como herramientas para cualquier número derivado, en lugar de hacer cuentas de cabeza.
//
// Fuentes de las fórmulas:
//  - Atmósfera estándar internacional (ISA, ICAO Doc 7488): troposfera hasta 11 km.
//  - Viscosidad del aire: ley de Sutherland (μ0 = 1,716·10⁻⁵ Pa·s a 273,15 K, S = 110,4 K).
//  - Polar parabólica CD = CD0 + k·CL², k = 1/(π·e·AR) (Anderson, «Aircraft Performance and Design»).
//  - Factor de Oswald de ala recta: Raymer, «Aircraft Design: A Conceptual Approach»:
//      e = 1,78·(1 − 0,045·AR^0,68) − 0,64   (estimación, válida para alas rectas de AR moderado).
//  - Despegue: integración con la aceleración media evaluada a 0,7·V_LO (método clásico de Anderson/Raymer).
//  - Motor eléctrico de corriente continua sin escobillas, modelo de 1.er orden (Kv, Rm, I0).
//  - Hélice: T = CT·ρ·n²·D⁴, P = CP·ρ·n³·D⁵. Los CT y CP por defecto son ORIENTATIVOS.
//  - Batería: tabla de tensión en reposo frente a carga, ORIENTATIVA (cambia con la marca, la temperatura y la carga).

export const G0 = 9.80665;          // m/s²
export const R_AIRE = 287.05287;    // J/(kg·K)
export const ISA = { T0: 288.15, P0: 101325, RHO0: 1.225, L: 0.0065 };
const EXP_ISA = G0 / (R_AIRE * ISA.L); // 5,25588

const fin = v => Number.isFinite(v);
const red = (v, d = 4) => (fin(v) ? +v.toPrecision(d + 2) : null);
function exigir(cond, mensaje) { if (!cond) throw new RangeError(mensaje); }

// ------------------------------------------------------------------ atmósfera
/** Atmósfera ISA a una altitud geopotencial (m), troposfera (0–11 000 m). */
export function atmosferaISA(altitud_m = 0) {
  exigir(fin(altitud_m) && altitud_m >= -500 && altitud_m <= 11000, 'altitud entre −500 y 11 000 m');
  const T = ISA.T0 - ISA.L * altitud_m;
  const p = ISA.P0 * (T / ISA.T0) ** EXP_ISA;
  return { altitud_m, temperatura_K: T, temperatura_C: T - 273.15, presion_Pa: p, densidad: p / (R_AIRE * T), viscosidad: viscosidadSutherland(T) };
}

/** Densidad con la presión y la temperatura medidas (aire seco: la humedad la baja menos de un 1 %). */
export function densidad(presion_Pa, temperatura_C) {
  exigir(fin(presion_Pa) && presion_Pa > 1000, 'presión en Pa');
  exigir(fin(temperatura_C) && temperatura_C > -80 && temperatura_C < 80, 'temperatura en °C');
  return presion_Pa / (R_AIRE * (temperatura_C + 273.15));
}

/** Altitud de densidad: la altitud ISA que tendría esa densidad (m). */
export function altitudDensidad(rho) {
  exigir(fin(rho) && rho > 0.3 && rho < 1.6, 'densidad en kg/m³');
  // ρ/ρ0 = (T/T0)^(EXP−1)
  return (ISA.T0 / ISA.L) * (1 - (rho / ISA.RHO0) ** (1 / (EXP_ISA - 1)));
}

/** Viscosidad dinámica del aire (Pa·s), ley de Sutherland. */
export function viscosidadSutherland(T_K) {
  exigir(fin(T_K) && T_K > 150 && T_K < 400, 'temperatura en K');
  const mu0 = 1.716e-5, T0 = 273.15, S = 110.4;
  return mu0 * (T_K / T0) ** 1.5 * (T0 + S) / (T_K + S);
}

/** Número de Reynolds de una cuerda. */
export function reynolds({ velocidad_ms, cuerda_m, densidad: rho, temperatura_C = 15 }) {
  exigir(fin(velocidad_ms) && velocidad_ms >= 0, 'velocidad en m/s'); exigir(fin(cuerda_m) && cuerda_m > 0, 'cuerda en m');
  const r = fin(rho) ? rho : atmosferaISA(0).densidad;
  const mu = viscosidadSutherland(temperatura_C + 273.15);
  return { reynolds: (r * velocidad_ms * cuerda_m) / mu, densidad: r, viscosidad: mu };
}

// ------------------------------------------------------------------ geometría y polar
/** Alargamiento, carga alar y cuerda media. */
export function geometria({ masa_kg, superficie_m2, envergadura_m }) {
  exigir(fin(superficie_m2) && superficie_m2 > 0, 'superficie en m²');
  const AR = fin(envergadura_m) && envergadura_m > 0 ? envergadura_m ** 2 / superficie_m2 : NaN;
  const W = fin(masa_kg) ? masa_kg * G0 : NaN;
  return { alargamiento: AR, cuerda_media_m: fin(envergadura_m) ? superficie_m2 / envergadura_m : NaN, peso_N: W, carga_alar_Nm2: W / superficie_m2, carga_alar_g_dm2: fin(masa_kg) ? (masa_kg * 1000) / (superficie_m2 * 100) : NaN };
}

/** Factor de Oswald de ala recta (Raymer). */
export function oswaldRaymer(AR) {
  exigir(fin(AR) && AR > 1 && AR < 40, 'alargamiento entre 1 y 40');
  return 1.78 * (1 - 0.045 * AR ** 0.68) - 0.64;
}

/**
 * Polar parabólica y velocidades características.
 * @param {{masa_kg:number, superficie_m2:number, alargamiento?:number, envergadura_m?:number, cd0?:number, oswald?:number,
 *          clmax?:number, densidad?:number}} o
 */
export function polar(o) {
  const g = geometria(o);
  const AR = fin(o.alargamiento) ? o.alargamiento : g.alargamiento;
  exigir(fin(AR), 'hace falta el alargamiento o la envergadura');
  exigir(fin(o.masa_kg) && o.masa_kg > 0, 'masa en kg');
  const e = fin(o.oswald) ? o.oswald : oswaldRaymer(AR);
  const CD0 = fin(o.cd0) ? o.cd0 : 0.03;
  const CLmax = fin(o.clmax) ? o.clmax : 1.2;
  const rho = fin(o.densidad) ? o.densidad : ISA.RHO0;
  const k = 1 / (Math.PI * e * AR);
  const W = g.peso_N, S = o.superficie_m2;
  const V = CL => Math.sqrt((2 * W) / (rho * S * CL));
  const CLmd = Math.sqrt(CD0 / k), CLmp = Math.sqrt((3 * CD0) / k);
  return {
    supuestos: { cd0: CD0, oswald: e, clmax: CLmax, densidad: rho, oswald_de: fin(o.oswald) ? 'dato' : 'Raymer (ala recta)', cd0_de: fin(o.cd0) ? 'dato' : 'supuesto 0,03', clmax_de: fin(o.clmax) ? 'dato' : 'supuesto 1,2' },
    alargamiento: AR, k, carga_alar_Nm2: g.carga_alar_Nm2,
    LD_max: 1 / (2 * Math.sqrt(CD0 * k)), CL_LDmax: CLmd,
    V_perdida_ms: V(CLmax),
    V_LDmax_ms: V(CLmd),            // hélice eléctrica: máximo alcance (distancia) a L/D máx
    V_min_potencia_ms: V(CLmp),     // máxima autonomía (tiempo) y mínima tasa de caída en planeo
    CL_min_potencia: CLmp,
    tasa_caida_min_ms: V(CLmp) / (CLmp / (CD0 + k * CLmp ** 2)),
    angulo_planeo_min_deg: Math.atan(1 / (1 / (2 * Math.sqrt(CD0 * k)))) * 180 / Math.PI,
  };
}

/** Resistencia y potencia necesarias a una velocidad. */
export function vueloNivelado({ masa_kg, superficie_m2, velocidad_ms, cd0 = 0.03, k, alargamiento, oswald, densidad: rho = ISA.RHO0 }) {
  exigir(fin(velocidad_ms) && velocidad_ms > 0, 'velocidad en m/s');
  const kk = fin(k) ? k : 1 / (Math.PI * (fin(oswald) ? oswald : oswaldRaymer(alargamiento)) * alargamiento);
  const W = masa_kg * G0, q = 0.5 * rho * velocidad_ms ** 2;
  const CL = W / (q * superficie_m2), CD = cd0 + kk * CL ** 2, D = q * superficie_m2 * CD;
  return { CL, CD, CDi: kk * CL ** 2, LD: CL / CD, resistencia_N: D, potencia_W: D * velocidad_ms, presion_dinamica_Pa: q };
}

/** Viraje nivelado: factor de carga, radio y aumento de la V de pérdida. */
export function viraje({ alabeo_deg, velocidad_ms, V_perdida_ms }) {
  exigir(fin(alabeo_deg) && alabeo_deg >= 0 && alabeo_deg < 89, 'alabeo entre 0 y 89°');
  const f = (alabeo_deg * Math.PI) / 180, n = 1 / Math.cos(f);
  return { factor_carga: n, radio_m: fin(velocidad_ms) && alabeo_deg > 0 ? velocidad_ms ** 2 / (G0 * Math.tan(f)) : Infinity, V_perdida_en_viraje_ms: fin(V_perdida_ms) ? V_perdida_ms * Math.sqrt(n) : null };
}

/** Planeo estacionario: ángulo, tasa de caída y distancia desde una altura. */
export function planeo({ LD, velocidad_ms, altura_m }) {
  exigir(fin(LD) && LD > 0, 'L/D positiva');
  const g = Math.atan(1 / LD);
  return { angulo_deg: (g * 180) / Math.PI, tasa_caida_ms: fin(velocidad_ms) ? velocidad_ms * Math.sin(g) : null, distancia_m: fin(altura_m) ? altura_m * LD : null };
}

/** Velocidad de ascenso por exceso de potencia: (T·V − D·V)/W. */
export function ascenso({ masa_kg, empuje_N, resistencia_N, velocidad_ms }) {
  exigir([masa_kg, empuje_N, resistencia_N, velocidad_ms].every(fin), 'masa, empuje, resistencia y velocidad');
  const W = masa_kg * G0, exceso = (empuje_N - resistencia_N) * velocidad_ms;
  return { exceso_potencia_W: exceso, velocidad_ascenso_ms: exceso / W, angulo_deg: (Math.asin(Math.max(-1, Math.min(1, (empuje_N - resistencia_N) / W))) * 180) / Math.PI };
}

/**
 * Distancia de despegue en tierra con la aceleración media a 0,7·V_LO.
 * a = [T − D − μ(W − L)] / m;  s = (V_LO − V_viento)² / (2a)
 */
export function despegue({ masa_kg, superficie_m2, empuje_N, cd0 = 0.03, k = 0.05, cl_carrera = 0.4, clmax = 1.2, mu = 0.05, viento_cara_ms = 0, densidad: rho = ISA.RHO0, factor_vlo = 1.1 }) {
  exigir([masa_kg, superficie_m2, empuje_N].every(v => fin(v) && v > 0), 'masa, superficie y empuje positivos');
  const W = masa_kg * G0;
  const Vs = Math.sqrt((2 * W) / (rho * superficie_m2 * clmax)), VLO = factor_vlo * Vs;
  const V7 = 0.7 * VLO, q = 0.5 * rho * V7 ** 2;
  const L = q * superficie_m2 * cl_carrera, D = q * superficie_m2 * (cd0 + k * cl_carrera ** 2);
  const a = (empuje_N - D - mu * (W - L)) / masa_kg;
  const Vg = Math.max(0, VLO - viento_cara_ms);
  return { V_perdida_ms: Vs, V_LO_ms: VLO, aceleracion_media_ms2: a, distancia_m: a > 0 ? Vg ** 2 / (2 * a) : Infinity, tiempo_s: a > 0 ? Vg / a : Infinity, supuestos: { mu, cl_carrera, clmax, cd0, k, factor_vlo, densidad: rho } };
}

// ------------------------------------------------------------------ motor y hélice
/**
 * Motor eléctrico de 1.er orden: rpm = Kv·(V − I·Rm); potencia útil = (V − I·Rm)·(I − I0).
 * @param {{kv:number, rm_ohm:number, i0_a:number, tension_v:number, corriente_a:number}} o
 */
export function motorPunto({ kv, rm_ohm, i0_a = 0, tension_v, corriente_a }) {
  exigir([kv, rm_ohm, tension_v, corriente_a].every(fin) && kv > 0 && rm_ohm >= 0, 'kv, rm, tensión y corriente');
  const E = tension_v - corriente_a * rm_ohm;
  const Pin = tension_v * corriente_a, Pout = Math.max(0, E * (corriente_a - i0_a));
  return { rpm: kv * E, potencia_entrada_W: Pin, potencia_eje_W: Pout, rendimiento: Pin > 0 ? Pout / Pin : 0, par_Nm: (60 / (2 * Math.PI * kv)) * Math.max(0, corriente_a - i0_a) };
}

/**
 * Motor + hélice en estático (avión parado). Resuelve el equilibrio par motor = par de la hélice.
 * CT y CP por defecto: ORIENTATIVOS para una hélice de aeromodelo de paso/diámetro ≈ 0,5–0,7.
 */
export function motorHelice({ kv, rm_ohm, i0_a = 0, tension_v, diametro_in, paso_in, ct, cp, acelerador = 1, densidad: rho = ISA.RHO0, r_bateria_ohm = 0 }) {
  exigir([kv, tension_v, diametro_in].every(v => fin(v) && v > 0) && fin(rm_ohm) && rm_ohm >= 0, 'kv, rm, tensión y diámetro');
  const D = diametro_in * 0.0254;
  const pd = fin(paso_in) && paso_in > 0 ? paso_in / diametro_in : 0.6;
  // Valores orientativos: CP crece con el paso; CT estático ~0,10–0,12 en hélices de aeromodelo.
  const CT = fin(ct) ? ct : 0.11, CP = fin(cp) ? cp : Math.max(0.025, Math.min(0.09, 0.035 + 0.035 * (pd - 0.4)));
  const Vm = tension_v * Math.max(0, Math.min(1, acelerador));
  const Kt = 60 / (2 * Math.PI * kv);
  // corriente para unas rps n: I = (Vm − n·60/Kv)/(Rm + Rbat)
  const I = n => (Vm - (n * 60) / kv) / (rm_ohm + r_bateria_ohm);
  const f = n => Kt * (I(n) - i0_a) - (CP * rho * n ** 3 * D ** 5) / (2 * Math.PI * n || 1);
  let lo = 1e-3, hi = (kv * Vm) / 60;
  if (!(hi > lo)) return { rpm: 0, corriente_a: 0, empuje_N: 0, empuje_g: 0, potencia_entrada_W: 0, potencia_eje_W: 0, rendimiento_motor: 0, supuestos: { ct: CT, cp: CP } };
  for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (f(m) > 0) lo = m; else hi = m; }
  const n = (lo + hi) / 2, Ia = Math.max(0, I(n));
  const T = CT * rho * n ** 2 * D ** 4, Peje = CP * rho * n ** 3 * D ** 5;
  return { rpm: n * 60, corriente_a: Ia, empuje_N: T, empuje_g: (T / G0) * 1000, potencia_entrada_W: Vm * Ia, potencia_eje_W: Peje, rendimiento_motor: Vm * Ia > 0 ? Peje / (Vm * Ia) : 0,
    gramos_por_vatio: Vm * Ia > 0 ? ((T / G0) * 1000) / (Vm * Ia) : 0, supuestos: { ct: CT, cp: CP, ct_cp_de: fin(ct) && fin(cp) ? 'dato' : 'orientativo', densidad: rho, tension_motor_v: Vm } };
}

// ------------------------------------------------------------------ batería
/** Tensión en reposo por celda (V) frente a carga (%). ORIENTATIVO: cambia con la marca, la temperatura y la edad. */
export const CURVAS_CELDA = {
  lipo: [[0, 3.27], [5, 3.61], [10, 3.69], [15, 3.71], [20, 3.73], [25, 3.75], [30, 3.77], [35, 3.79], [40, 3.80], [45, 3.82], [50, 3.84], [55, 3.85], [60, 3.87], [65, 3.91], [70, 3.95], [75, 3.98], [80, 4.02], [85, 4.08], [90, 4.11], [95, 4.15], [100, 4.20]],
  liion: [[0, 3.00], [5, 3.45], [10, 3.68], [20, 3.74], [30, 3.77], [40, 3.79], [50, 3.82], [60, 3.87], [70, 3.92], [80, 3.98], [90, 4.06], [100, 4.20]],
};
export const TENSION_MIN_CELDA = { lipo: 3.3, liion: 3.0 }; // con carga, no bajar de aquí (orientativo)

/** Carga estimada (%) con la tensión en reposo de una celda. */
export function cargaPorTension(v_celda, quimica = 'lipo') {
  const c = CURVAS_CELDA[quimica] || CURVAS_CELDA.lipo;
  if (!fin(v_celda)) return NaN;
  if (v_celda <= c[0][1]) return 0;
  if (v_celda >= c[c.length - 1][1]) return 100;
  for (let i = 1; i < c.length; i++) if (v_celda <= c[i][1]) { const [p0, v0] = c[i - 1], [p1, v1] = c[i]; return p0 + ((v_celda - v0) / (v1 - v0)) * (p1 - p0); }
  return NaN;
}

/** Nº de celdas probable con la tensión del pack (solo si no se sabe; se marca como estimado). */
export function celdasProbables(v_pack) {
  if (!fin(v_pack) || v_pack <= 0) return NaN;
  return Math.max(1, Math.ceil(v_pack / 4.25));
}

/** mAh consumidos integrando la corriente (A) en el tiempo (s), por trapecios. */
export function mahConsumidos(t_s, corriente_a) {
  let q = 0;
  for (let i = 1; i < t_s.length; i++) { const dt = t_s[i] - t_s[i - 1], a = corriente_a[i - 1], b = corriente_a[i]; if (dt > 0 && dt < 5 && fin(a) && fin(b)) q += ((a + b) / 2) * dt; }
  return (q / 3600) * 1000;
}

/**
 * Estado de la batería: tensión por celda, % estimado, tasa C y autonomía.
 * @param {{celdas?:number, quimica?:'lipo'|'liion', capacidad_mah?:number, tension_v?:number, corriente_a?:number, consumido_mah?:number, reserva_pct?:number}} o
 */
export function bateria({ celdas, quimica = 'lipo', capacidad_mah, tension_v, corriente_a, consumido_mah, reserva_pct = 20 }) {
  const n = fin(celdas) && celdas > 0 ? celdas : celdasProbables(tension_v);
  const vc = fin(tension_v) ? tension_v / n : NaN;
  const pctTension = cargaPorTension(vc, quimica);
  const pctConsumo = fin(capacidad_mah) && capacidad_mah > 0 && fin(consumido_mah) ? Math.max(0, 100 - (consumido_mah / capacidad_mah) * 100) : NaN;
  const quedan = fin(capacidad_mah) && fin(consumido_mah) ? capacidad_mah * (1 - reserva_pct / 100) - consumido_mah : NaN;
  return {
    celdas: n, celdas_de: fin(celdas) && celdas > 0 ? 'dato' : 'estimado por la tensión', tension_celda_v: vc,
    carga_por_tension_pct: pctTension, carga_por_consumo_pct: pctConsumo,
    tasa_C: fin(corriente_a) && fin(capacidad_mah) && capacidad_mah > 0 ? corriente_a / (capacidad_mah / 1000) : NaN,
    potencia_W: fin(tension_v) && fin(corriente_a) ? tension_v * corriente_a : NaN,
    energia_total_Wh: fin(capacidad_mah) ? (capacidad_mah / 1000) * 3.7 * n : NaN,
    mah_hasta_reserva: quedan,
    autonomia_min: fin(quedan) && fin(corriente_a) && corriente_a > 0.05 ? Math.max(0, (quedan / 1000 / corriente_a) * 60) : NaN,
    baja: fin(vc) && vc < (TENSION_MIN_CELDA[quimica] || 3.3),
    nota: 'El % por tensión solo vale con la batería en reposo; con corriente la tensión cae y el % sale bajo. El % por consumo depende de que la capacidad real sea la nominal.',
  };
}

/** Redondea todos los números de un objeto (para las respuestas de las herramientas). */
export function redondear(o, d = 4) {
  if (typeof o === 'number') return red(o, d);
  if (Array.isArray(o)) return o.map(x => redondear(x, d));
  if (o && typeof o === 'object') return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, redondear(v, d)]));
  return o;
}
