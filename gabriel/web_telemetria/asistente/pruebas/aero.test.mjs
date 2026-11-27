// Cálculo aeronáutico: contra valores de referencia conocidos y contra sí mismo (consistencia).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../lib/aero.mjs';

const cerca = (v, ref, tol, txt) => assert.ok(Math.abs(v - ref) <= tol, `${txt}: ${v} frente a ${ref} (±${tol})`);

test('atmósfera ISA: 0 m, 1000 m y 11 000 m (tablas ICAO)', () => {
  const a0 = A.atmosferaISA(0);
  cerca(a0.densidad, 1.225, 1e-4, 'ρ a 0 m'); cerca(a0.presion_Pa, 101325, 0.01, 'p a 0 m'); cerca(a0.temperatura_C, 15, 1e-9, 'T a 0 m');
  const a1 = A.atmosferaISA(1000);
  cerca(a1.densidad, 1.1117, 5e-4, 'ρ a 1000 m'); cerca(a1.presion_Pa, 89875, 5, 'p a 1000 m'); cerca(a1.temperatura_C, 8.5, 1e-9, 'T a 1000 m');
  const a11 = A.atmosferaISA(11000);
  cerca(a11.presion_Pa, 22632, 5, 'p a 11 km'); cerca(a11.densidad, 0.3639, 5e-4, 'ρ a 11 km');
  assert.throws(() => A.atmosferaISA(20000), RangeError);
});

test('densidad con presión y temperatura reales, y altitud de densidad', () => {
  cerca(A.densidad(101325, 15), 1.225, 1e-3, 'ISA');
  cerca(A.densidad(101325, 35), 1.1455, 1e-3, '35 °C (día de calor)');
  cerca(A.altitudDensidad(A.atmosferaISA(1000).densidad), 1000, 0.5, 'altitud de densidad');
});

test('viscosidad (Sutherland) y número de Reynolds', () => {
  cerca(A.viscosidadSutherland(288.15), 1.789e-5, 0.002e-5, 'μ a 15 °C');
  cerca(A.viscosidadSutherland(273.15), 1.716e-5, 1e-9, 'μ0');
  const r = A.reynolds({ velocidad_ms: 15, cuerda_m: 0.25 });
  cerca(r.reynolds, 2.5e5, 0.1e5, 'Re de un ala de 0,25 m a 15 m/s');
});

test('geometría, Oswald de Raymer y polar', () => {
  const g = A.geometria({ masa_kg: 3.2, superficie_m2: 0.42, envergadura_m: 1.8 });
  cerca(g.alargamiento, 7.714, 1e-3, 'AR'); cerca(g.carga_alar_Nm2, 74.72, 0.01, 'W/S'); cerca(g.carga_alar_g_dm2, 76.19, 0.01, 'g/dm²');
  cerca(A.oswaldRaymer(8), 1.78 * (1 - 0.045 * 8 ** 0.68) - 0.64, 1e-12, 'Raymer');
  const p = A.polar({ masa_kg: 3.2, superficie_m2: 0.42, envergadura_m: 1.8, cd0: 0.035, oswald: 0.8, clmax: 1.4 });
  cerca(p.LD_max, 1 / (2 * Math.sqrt(0.035 / (Math.PI * 0.8 * 7.714285714))), 1e-9, 'L/D máx = 1/(2√(CD0·k))');
  // a la V de L/D máx, el vuelo nivelado da esa misma L/D (consistencia)
  const n = A.vueloNivelado({ masa_kg: 3.2, superficie_m2: 0.42, velocidad_ms: p.V_LDmax_ms, cd0: 0.035, k: p.k });
  cerca(n.LD, p.LD_max, 1e-9, 'L/D en V_LDmax'); cerca(n.CDi, 0.035, 1e-9, 'en L/D máx, CDi = CD0');
  // en mínima potencia, CDi = 3·CD0
  cerca(A.vueloNivelado({ masa_kg: 3.2, superficie_m2: 0.42, velocidad_ms: p.V_min_potencia_ms, cd0: 0.035, k: p.k }).CDi, 0.105, 1e-9, 'CDi = 3·CD0 en mínima potencia');
  assert.ok(p.V_min_potencia_ms < p.V_LDmax_ms && p.V_perdida_ms > 0);
  cerca(p.V_perdida_ms, Math.sqrt(2 * 3.2 * A.G0 / (1.225 * 0.42 * 1.4)), 1e-9, 'Vs');
});

test('viraje, planeo y ascenso', () => {
  const v = A.viraje({ alabeo_deg: 60, velocidad_ms: 15, V_perdida_ms: 9 });
  cerca(v.factor_carga, 2, 1e-9, 'n a 60°'); cerca(v.V_perdida_en_viraje_ms, 9 * Math.SQRT2, 1e-9, 'Vs·√n'); cerca(v.radio_m, 225 / (A.G0 * Math.sqrt(3)), 1e-9, 'radio');
  const g = A.planeo({ LD: 10, velocidad_ms: 12, altura_m: 50 });
  cerca(g.distancia_m, 500, 1e-9, 'distancia'); cerca(g.tasa_caida_ms, 12 * Math.sin(Math.atan(0.1)), 1e-9, 'caída');
  const c = A.ascenso({ masa_kg: 2, empuje_N: 10, resistencia_N: 4, velocidad_ms: 12 });
  cerca(c.velocidad_ascenso_ms, (6 * 12) / (2 * A.G0), 1e-9, 'Vz = (T−D)·V/W');
});

test('despegue: coherente con la integración paso a paso', () => {
  const o = { masa_kg: 3.2, superficie_m2: 0.42, empuje_N: 15, cd0: 0.03, k: 0.05, cl_carrera: 0.4, clmax: 1.2, mu: 0.05 };
  const d = A.despegue(o);
  // integración numérica de la carrera para comparar con la aproximación a 0,7·V_LO
  let v = 0, s = 0; const dt = 0.001, W = 3.2 * A.G0;
  while (v < d.V_LO_ms) { const q = 0.5 * 1.225 * v * v; const a = (15 - q * 0.42 * (0.03 + 0.05 * 0.16) - 0.05 * (W - q * 0.42 * 0.4)) / 3.2; v += a * dt; s += v * dt; }
  cerca(d.distancia_m, s, 0.06 * s, 'despegue ≈ integración (±6 %)');
  assert.ok(A.despegue({ ...o, viento_cara_ms: 3 }).distancia_m < d.distancia_m, 'con viento de cara, menos');
  assert.equal(A.despegue({ ...o, empuje_N: 1 }).distancia_m, Infinity, 'sin empuje suficiente no despega');
});

test('motor eléctrico de 1.er orden y hélice', () => {
  const m = A.motorPunto({ kv: 1000, rm_ohm: 0.1, i0_a: 1, tension_v: 12, corriente_a: 20 });
  cerca(m.rpm, 10000, 1e-6, 'rpm = Kv(V − I·Rm)'); cerca(m.potencia_eje_W, 10 * 19, 1e-9, 'P eje'); cerca(m.rendimiento, 190 / 240, 1e-9, 'η');
  const h = A.motorHelice({ kv: 920, rm_ohm: 0.09, i0_a: 0.5, tension_v: 11.1, diametro_in: 10, paso_in: 6 });
  // equilibrio: el par del motor iguala al de la hélice
  const Kt = 60 / (2 * Math.PI * 920), n = h.rpm / 60, D = 0.254;
  cerca(Kt * (h.corriente_a - 0.5), (h.supuestos.cp * 1.225 * n ** 2 * D ** 5) / (2 * Math.PI), 1e-4, 'par motor = par hélice');
  assert.ok(h.empuje_g > 600 && h.empuje_g < 1800, 'empuje del orden de 1 kg: ' + h.empuje_g);
  assert.ok(h.corriente_a > 8 && h.corriente_a < 30 && h.rendimiento_motor > 0.6 && h.rendimiento_motor < 0.95);
  assert.equal(h.supuestos.ct_cp_de, 'orientativo');
  assert.ok(A.motorHelice({ kv: 920, rm_ohm: 0.09, i0_a: 0.5, tension_v: 11.1, diametro_in: 10, paso_in: 6, acelerador: 0.5 }).corriente_a < h.corriente_a / 2, 'a medio gas, mucho menos');
});

test('batería: curva, mAh integrados, tasa C y autonomía', () => {
  cerca(A.cargaPorTension(3.84), 50, 1e-9, 'LiPo 3,84 V'); assert.equal(A.cargaPorTension(4.3), 100); assert.equal(A.cargaPorTension(3.0), 0);
  assert.equal(A.celdasProbables(12.4), 3); assert.equal(A.celdasProbables(7.6), 2); assert.equal(A.celdasProbables(4.0), 1);
  const t = Array.from({ length: 361 }, (_, i) => i), I = t.map(() => 10);
  cerca(A.mahConsumidos(t, I), 1000, 1e-9, '10 A durante 6 min = 1000 mAh');
  const b = A.bateria({ celdas: 3, capacidad_mah: 2200, tension_v: 11.4, corriente_a: 22, consumido_mah: 700 });
  cerca(b.tasa_C, 10, 1e-9, '22 A con 2200 mAh = 10 C'); cerca(b.tension_celda_v, 3.8, 1e-9, 'V por celda');
  cerca(b.mah_hasta_reserva, 2200 * 0.8 - 700, 1e-9, 'hasta el 20 % de reserva'); cerca(b.autonomia_min, (1060 / 1000 / 22) * 60, 1e-9, 'autonomía');
  assert.equal(A.bateria({ tension_v: 11.1 }).celdas_de, 'estimado por la tensión');
  assert.equal(A.bateria({ celdas: 3, tension_v: 9.6 }).baja, true);
});

test('redondear deja números legibles', () => {
  assert.deepEqual(A.redondear({ a: 1.23456789, b: [2.000001], c: 'x', d: null }), { a: 1.23457, b: [2], c: 'x', d: null });
});
