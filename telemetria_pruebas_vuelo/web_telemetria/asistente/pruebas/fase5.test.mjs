// Fase 5: uso de tokens, motores y baterías, fichas en el vuelo, conocimiento, meteo, cálculo,
// formato $TLM con corriente y viento en vivo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { montar, json, leerSSE, contexto, vuelo } from './ayudas.mjs';
import { crearEjecutor, DEFINICIONES } from '../lib/herramientas.mjs';
import { Conocimiento, textoPDF } from '../lib/conocimiento.mjs';
import { crearMeteo } from '../lib/meteo.mjs';
import { parsearTLM, resultadosVivo, EstimadorViento, ajustarCirculo, vAire } from '../lib/vivo.mjs';
import { simulate, lineaTLM } from '../lib/simulador.mjs';
import { diffFichas } from '../lib/fichas.mjs';

const esperar = ms => new Promise(r => setTimeout(r, ms));
const put = (s, ruta, cuerpo, cab = {}) => s.pedir(ruta, { method: 'PUT', headers: { 'content-type': 'application/json', ...cab }, body: JSON.stringify(cuerpo) });

test('barra de uso: tokens del último análisis, de hoy y de la sesión; histórico diario; difundido', async () => {
  const s = await montar({ guion: [{ texto: 'Hola' }] });
  try {
    await leerSSE(await s.pedir('/api/ia/chat', json({ mensajes: [{ role: 'user', content: 'hola' }] })));
    await leerSSE(await s.pedir('/api/ia/chat', json({ mensajes: [{ role: 'user', content: 'otra' }] })));
    const c = await (await s.pedir('/api/consumo', { headers: { 'x-ip-prueba': '192.168.43.9' } })).json(); // lo ve cualquiera
    assert.equal(c.hoy.analisis, 2); assert.equal(c.hoy.entrada, 2000); assert.equal(c.hoy.salida, 400);
    assert.equal(c.sesion.analisis, 2); assert.equal(c.ultimo.tipo, 'chat'); assert.equal(c.ultimo.entrada, 1000);
    assert.equal(c.historico.at(-1).dia, c.hoy.dia); assert.equal(c.modo, 'api'); assert.equal(c.limitePlan, null);
  } finally { await s.cerrar(); }
});

test('motores y baterías: biblioteca, validación y el vuelo guarda la ficha de ese día', async () => {
  const s = await montar();
  try {
    assert.equal((await put(s, '/api/motores/m1', { id: 'm1', nombre: 'X2212', kv: 5 })).status, 400, 'Kv fuera de rango');
    const m = await (await put(s, '/api/motores/m1', { id: 'm1', nombre: 'Sunnysky X2212', kv: 980, rm_ohm: 0.09, i0_a: 0.5, imax_a: 25, banco: [{ tension_v: 11.1, corriente_a: 18, empuje_g: 1100, rpm: 8800 }] })).json();
    assert.equal(m.banco.length, 1);
    await put(s, '/api/motores/m2', { id: 'm2', nombre: 'Sunnysky X2212 (copia)', kv: 1250, rm_ohm: 0.07, basadoEn: 'm1' });
    await put(s, '/api/baterias/b1', { id: 'b1', nombre: '3S 2200', quimica: 'lipo', celdas: 3, capacidad_mah: 2200, c_descarga: 30 });
    await put(s, '/api/aviones/a1', { id: 'a1', nombre: 'Halcón', masa_despegue_kg: 3.2, superficie_m2: 0.42, envergadura_m: 1.8, motorId: 'm1', bateriaId: 'b1' });
    await put(s, '/api/aviones/a2', { id: 'a2', nombre: 'Halcón (copia)', masa_despegue_kg: 3.3, superficie_m2: 0.46, envergadura_m: 2.0, motorId: 'm1', bateriaId: 'b1', basadoEn: 'a1' });
    assert.equal((await (await s.pedir('/api/motores')).json()).length, 2);
    await put(s, '/api/vuelos/v1', vuelo('v1', { avionId: 'a1' }));
    // se edita el motor después: el vuelo conserva la ficha de ese día
    await put(s, '/api/motores/m1', { id: 'm1', nombre: 'Sunnysky X2212', kv: 1100, rm_ohm: 0.09 });
    await put(s, '/api/vuelos/v1', vuelo('v1', { avionId: 'a1', name: 'otro nombre' }));
    const v = await (await s.pedir('/api/vuelos/v1')).json();
    assert.equal(v.avionFicha.nombre, 'Halcón'); assert.equal(v.motorFicha.kv, 980); assert.equal(v.bateriaFicha.capacidad_mah, 2200); assert.equal(v.avionFicha.imagen, undefined);
    // diferencias entre el avión y su copia (herramienta de la IA)
    const ej = crearEjecutor({ almacen: s.a.almacen, aviones: s.a.aviones, motores: s.a.motores, baterias: s.a.baterias });
    const d = await ej('diferencias_aviones', { avion_a: 'a1', avion_b: 'a2' });
    assert.equal(d.b_basado_en_a, true);
    assert.deepEqual(d.cambios.map(c => c.campo).sort(), ['alargamiento', 'carga_alar_Nm2', 'cuerda_media_m', 'envergadura_m', 'masa_despegue_kg', 'superficie_m2']);
    assert.equal((await ej('get_motor', { id: 'm2' })).basadoEn, 'm1');
    assert.equal((await ej('listar_baterias', {})).length, 1);
    assert.deepEqual(diffFichas({ a: 1, id: 'x' }, { a: 1, id: 'y' }), []);
  } finally { await s.cerrar(); }
});

test('herramientas de cálculo: atmósfera, Reynolds, actuaciones, motor y batería (con supuestos y errores claros)', async () => {
  const ej = crearEjecutor({ almacen: { listar: async () => [] } });
  const at = await ej('calcular_atmosfera', { altitud_m: 1000 });
  assert.ok(Math.abs(at.densidad - 1.1116) < 1e-3);
  const at2 = await ej('calcular_atmosfera', { presion_pa: 101325, temperatura_c: 35 });
  assert.ok(Math.abs(at2.densidad - 1.1455) < 2e-3 && at2.altitud_densidad_m > 600);
  const re = await ej('calcular_reynolds', { velocidad_ms: 15, cuerda_m: 0.25 });
  assert.ok(re.reynolds > 2.4e5 && re.reynolds < 2.7e5);
  const ac = await ej('calcular_actuaciones', { masa_kg: 3.2, superficie_m2: 0.42, envergadura_m: 1.8, velocidad_ms: 14, alabeo_deg: 30, empuje_n: 12, altura_m: 50 });
  assert.equal(ac.polar.supuestos.cd0_de, 'supuesto 0,03'); assert.ok(ac.despegue.distancia_m > 5 && ac.despegue.distancia_m < 60); assert.ok(ac.viraje.factor_carga > 1.15);
  const mo = await ej('calcular_motor_helice', { kv: 920, rm_ohm: 0.09, i0_a: 0.5, tension_v: 11.1, diametro_in: 10, paso_in: 6, corriente_a: 15 });
  assert.equal(mo.estatico.supuestos.ct_cp_de, 'orientativo'); assert.ok(mo.a_esa_corriente.rpm > 8000);
  const ba = await ej('calcular_bateria', { celdas: 3, capacidad_mah: 2200, tension_v: 11.4, corriente_a: 22, consumido_mah: 700 });
  assert.equal(ba.tasa_C, 10);
  assert.match((await ej('calcular_reynolds', { velocidad_ms: 15 })).error, /cuerda/);
  for (const n of ['calcular_atmosfera', 'calcular_reynolds', 'calcular_actuaciones', 'calcular_motor_helice', 'calcular_bateria', 'buscar_conocimiento', 'get_motor', 'listar_motores', 'diferencias_aviones']) assert.ok(DEFINICIONES.some(d => d.name === n), n);
});

/** PDF mínimo con un flujo de texto comprimido. */
function pdfDePrueba(lineas) {
  const cont = 'BT /F1 12 Tf 72 720 Td ' + lineas.map((l, i) => `${i ? 'T* ' : ''}(${l.replace(/[()\\]/g, m => '\\' + m)}) Tj`).join(' ') + ' ET';
  const z = deflateSync(Buffer.from(cont, 'latin1'));
  return Buffer.concat([Buffer.from('%PDF-1.4\n1 0 obj\n<< /Length ' + z.length + ' /Filter /FlateDecode >>\nstream\n', 'latin1'), z, Buffer.from('\nendstream\nendobj\n%%EOF', 'latin1')]);
}

test('base de conocimiento: busca en los .md del equipo y en la normativa (PDF y .txt)', async () => {
  const k = new Conocimiento(new URL('../conocimiento', import.meta.url).pathname);
  const r = await k.buscar('INA219 shunt corriente máxima');
  assert.ok(r.length && r[0].archivo === 'sensores.md' && /0,1 Ω/.test(r[0].texto), JSON.stringify(r[0]));
  const o = await k.buscar('factor de Oswald Raymer');
  assert.equal(o[0].archivo, 'aeromodelos.md');
  assert.deepEqual(await k.buscar('zzzzqqq'), []);
  // normativa propia: un PDF de texto, un PDF ilegible y un .txt
  const dir = await mkdtemp(join(tmpdir(), 'conoc-')); await mkdir(join(dir, 'normativa'));
  await writeFile(join(dir, 'normativa', 'reglamento.pdf'), pdfDePrueba(['Reglamento de prueba XtraChallenge', 'La distancia maxima de despegue es de 20 metros sobre la pista marcada.', 'El peso maximo al despegue es de 5 kg incluida la carga util.', 'Se permite una sola bateria LiPo de hasta 3 celdas por avion y manga.']));
  await writeFile(join(dir, 'normativa', 'escaneado.pdf'), Buffer.from('%PDF-1.4\n1 0 obj << /Length 3 /Filter /DCTDecode >>\nstream\nabc\nendstream\n%%EOF'));
  await writeFile(join(dir, 'normativa', 'anexo.txt'), 'Anexo de seguridad.\n\nEl failsafe debe cortar el motor si se pierde la radio.');
  const k2 = new Conocimiento(dir);
  const av = await k2.cargar();
  assert.ok(av.some(a => /escaneado\.pdf/.test(a)), 'avisa del PDF que no se puede leer');
  const d = await k2.buscar('distancia de despegue reglamento');
  assert.equal(d[0].archivo, 'normativa/reglamento.pdf'); assert.match(d[0].texto, /20 metros/);
  assert.equal((await k2.buscar('failsafe motor'))[0].archivo, 'normativa/anexo.txt');
  assert.equal(textoPDF(Buffer.from('no es un pdf')).legible, false);
});

test('meteo (Open-Meteo, falso): hora más cercana, unidades y caché; en el vuelo guardado', async () => {
  let llamadas = 0, url = '';
  const m = crearMeteo({ hacerFetch: async u => { llamadas++; url = u; return { ok: true, json: async () => ({ hourly: { time: ['2026-11-25T10:00', '2026-11-25T11:00'], temperature_2m: [17, 18.5], relative_humidity_2m: [60, 55], surface_pressure: [1012.3, 1011.8], pressure_msl: [1015, 1014.6], wind_speed_10m: [3.1, 4.2], wind_direction_10m: [240, 250], wind_gusts_10m: [6, 7.5] } }) }; } });
  const r = await m.obtener(36.53, -6.21, '2026-11-25T10:50:00Z');
  assert.equal(r.temperatura_C, 18.5); assert.equal(r.presion_superficie_Pa, 101180); assert.equal(r.viento_ms, 4.2); assert.equal(r.rachas_ms, 7.5);
  assert.match(url, /wind_speed_unit=ms/); assert.match(url, /start_date=2026-11-25/);
  await m.obtener(36.53, -6.21, '2026-11-25T10:55:00Z'); assert.equal(llamadas, 1, 'caché');
  assert.equal(await crearMeteo({ hacerFetch: async () => { throw new Error('sin red'); } }).obtener(36, -6), null);
  const s = await montar({ meteo: { obtener: async (lat, lon) => ({ fuente: 'Open-Meteo (modelo)', temperatura_C: 20, presion_superficie_Pa: 101000, viento_ms: 3, lat, lon }) } });
  try {
    await put(s, '/api/vuelos/v1', vuelo('v1', { lugar: { lat: 36.5, lon: -6.2 } }));
    const v = await (await s.pedir('/api/vuelos/v1')).json();
    assert.equal(v.meteo.temperatura_C, 20); assert.equal(v.meteo.lat, 36.5);
    const q = await (await s.pedir('/api/meteo?lat=36.5&lon=-6.2&t=2026-11-25T10:00:00Z')).json();
    assert.equal(q.viento_ms, 3);
    assert.equal((await s.pedir('/api/meteo?lat=x')).status, 400);
  } finally { await s.cerrar(); }
  const s2 = await montar({ internet: false, meteo: { obtener: async () => { throw new Error('no debería llamarse'); } } });
  try { await put(s2, '/api/vuelos/v2', vuelo('v2', { lugar: { lat: 36.5, lon: -6.2 } })); assert.equal((await (await s2.pedir('/api/vuelos/v2')).json()).meteo, undefined, 'sin internet se omite'); }
  finally { await s2.cerrar(); }
});

test('$TLM con corriente y mAh al final; las líneas antiguas siguen valiendo; energía del vivo', () => {
  const vieja = '$TLM,412,206000,84.2,1.4,13.9,75.3,36.5352411,-6.2088120,9.8,-0.6,0.12,1.02,100,15,4.02,3,11,-71,8.2';
  const a = parsearTLM(vieja);
  assert.equal(a.vbat, 4.02); assert.equal(a.snr, 8.2); assert.equal(a.ibat, null); assert.equal(a.mah, null);
  const nueva = parsearTLM(vieja.replace('4.02', '11.42') + ',17.85,312');
  assert.equal(nueva.ibat, 17.85); assert.equal(nueva.mah, 312);
  assert.equal(lineaTLM(a).split(',').length, 20, 'sin sensor: la línea es como la antigua');
  const { live } = simulate();
  assert.ok(live.every(p => p.ibat > 0 && p.mah >= 0), 'el simulador genera corriente y mAh');
  assert.ok(Math.max(...live.map(p => p.ibat)) > 15 && Math.max(...live.map(p => p.ibat)) < 20, 'a fondo, ~17 A');
  const P = live.map((p, i) => parsearTLM(lineaTLM({ ...p, seq: i + 1, t_ms: Math.round(p.t * 1000) })));
  const m = resultadosVivo(P, 0);
  assert.ok(m.mah_consumidos > 200 && m.mah_consumidos < 1200, 'mAh: ' + m.mah_consumidos);
  assert.ok(m.energia_wh > 2 && m.energia_wh < 15, 'Wh: ' + m.energia_wh);
  assert.ok(Math.abs(m.energia_wh - m.mah_consumidos / 1000 * 11.5) < 1.5, 'Wh ≈ Ah × V');
  assert.equal(resultadosVivo([vieja, vieja.replace('412,206000', '413,206500')].map(parsearTLM), 0).corriente_max_a, null);
});

test('viento en vivo: ajuste de circunferencia, giro completo y vuelo simulado', () => {
  // círculo perfecto: aire 14 m/s, viento 3 m/s que viene del 72°
  const hacia = (72 + 180) * Math.PI / 180, wE = 3 * Math.sin(hacia), wN = 3 * Math.cos(hacia);
  const E = new EstimadorViento(); let est = null;
  for (let i = 0; i <= 50; i++) { const h = i * 9 * Math.PI / 180, e = 14 * Math.sin(h) + wE, n = 14 * Math.cos(h) + wN; const gs = Math.hypot(e, n), crs = (Math.atan2(e, n) * 180 / Math.PI + 360) % 360; est = E.añadir({ gs, crs, t_ms: i * 500 }) || est; }
  assert.ok(est, 'detecta el círculo'); assert.ok(Math.abs(est.v - 3) < 0.05); assert.ok(Math.abs(est.desde_deg - 72) <= 1); assert.ok(Math.abs(est.va - 14) < 0.05);
  assert.ok(Math.abs(vAire(est.vmax, 72 + 180, est) - 14) < 0.3, 'con viento de cola, V aire = V suelo − viento');
  assert.equal(ajustarCirculo([{ e: 0, n: 0 }, { e: 1, n: 1 }, { e: 2, n: 2 }]), null, 'puntos en línea: no hay círculo');
  // recta: nunca da viento
  const R = new EstimadorViento(); let x = null; for (let i = 0; i < 200; i++) x = R.añadir({ gs: 14, crs: 75, t_ms: i * 500 }) || x; assert.equal(x, null);
  // el vuelo simulado: viento de 2 m/s del 75°
  const S = new EstimadorViento(); let w = null;
  simulate().live.forEach((p, i) => { w = S.añadir(parsearTLM(lineaTLM({ ...p, seq: i + 1, t_ms: Math.round(p.t * 1000) }))) || w; });
  assert.ok(w && Math.abs(w.v - 2) < 0.3 && Math.abs(w.desde_deg - 75) < 6, JSON.stringify(w));
});

test('viento en vivo en el asistente: se difunde, está en el estado y se guarda en el vuelo en vivo', async () => {
  const s = await montar({ env: { ANTHROPIC_API_KEY: '' }, estadoCuenta: async () => ({ estado: 'sin_sesion' }) });
  try {
    const { live } = simulate(); const u = live.at(-1);
    const L = live.concat(Array.from({ length: 30 }, (_, k) => ({ ...u, t: u.t + 0.5 * (k + 1), gs: 0, vz: 0, thr: 0 }))).map((p, i) => lineaTLM({ ...p, seq: i + 1, t_ms: Math.round(p.t * 1000) }));
    for (const l of L) s.serie.enviar(l);
    await esperar(80);
    const est = await (await s.pedir('/api/estado')).json();
    assert.ok(est.viento && Math.abs(est.viento.v - 2) < 0.3, JSON.stringify(est.viento));
    const [pe] = await (await s.pedir('/api/pendientes')).json();
    const p = await (await s.pedir('/api/pendientes/' + pe.id)).json();
    assert.ok(Math.abs(p.m.viento_ms - 2) < 0.3); assert.match(p.m.viento_metodo, /círculo/); assert.ok(p.vientoVivo.length >= 1);
    assert.ok(p.m.mah_consumidos > 100);
  } finally { await s.cerrar(); }
});

test('STL del avión: medidas validadas en la ficha, archivo guardado y herramienta de la IA', async () => {
  const s = await montar();
  try {
    // cubo de 2 triángulos ASCII (basta para comprobar la ruta)
    const stl = 'solid ala\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1000 0 0\nvertex 0 1800 0\nendloop\nendfacet\nendsolid ala\n';
    await put(s, '/api/aviones/a1', { id: 'a1', nombre: 'Halcón', stl: { archivo: 'ala.stl', unidades: 'mm', ejes: 'X largo, Y envergadura, Z vertical', soloAla: true, medidas: { envergadura_m: 1.8, superficie_alar_m2: 0.42, cuerda_media_m: 0.233 } } });
    assert.equal((await put(s, '/api/aviones/a2', { id: 'a2', nombre: 'Mal', stl: { medidas: { envergadura_m: 99 } } })).status, 400);
    assert.equal((await s.pedir('/api/aviones/a1/stl', { method: 'PUT', body: 'esto no es un stl' })).status, 400);
    assert.equal((await s.pedir('/api/aviones/a1/stl', { method: 'PUT', body: stl })).status, 200);
    assert.equal((await s.pedir('/api/aviones/zz/stl', { method: 'PUT', body: stl })).status, 404);
    const ej = crearEjecutor({ almacen: s.a.almacen, aviones: s.a.aviones, leerStlAvion: async id => Buffer.from((await (await s.pedir(`/api/aviones/${id}/stl`)).arrayBuffer())) });
    const r = await ej('medidas_stl_avion', { id: 'a1' });
    assert.equal(r.medidas.superficie_alar_m2, 0.42); assert.equal(r.unidades, 'mm'); assert.equal(r.archivo_en_el_portatil, true);
  } finally { await s.cerrar(); }
});

test('GPS M10 y brújula: líneas con vz_gps, hacc y hdg; viento por brújula con el vuelo simulado', async () => {
  const { parsearTLM: P } = await import('../lib/vivo.mjs');
  const { vientoPorBrujula, VientoBrujula } = await import('../lib/vivo.mjs');
  const l = P('$TLM,412,206000,84.2,1.40,13.90,75.3,36.5352411,-6.2088120,9.80,-0.60,0.12,1.020,100,15,11.420,3,14,-71,8.2,,,1.52,1.8,77.1');
  assert.equal(l.ibat, null); assert.equal(l.vz_gps, 1.52); assert.equal(l.hacc, 1.8); assert.equal(l.hdg, 77.1);
  // círculo sintético: aire 14 m/s, viento 3 m/s que viene del 200°
  const hacia = (200 + 180) * Math.PI / 180, Q = [];
  for (let i = 0; i < 40; i++) { const h = i * 10, e = 14 * Math.sin(h * Math.PI / 180) + 3 * Math.sin(hacia), n = 14 * Math.cos(h * Math.PI / 180) + 3 * Math.cos(hacia); Q.push({ gs: Math.hypot(e, n), crs: (Math.atan2(e, n) * 180 / Math.PI + 360) % 360, hdg: h % 360 }); }
  const w = vientoPorBrujula(Q);
  assert.ok(Math.abs(w.v - 3) < 0.01 && Math.abs(w.desde_deg - 200) <= 1 && Math.abs(w.va - 14) < 0.01 && w.buena, JSON.stringify(w));
  assert.equal(vientoPorBrujula(Q.map(q => ({ ...q, hdg: 75, crs: 75 }))).sinVariacion, true, 'en recta no se puede');
  // vuelo simulado (viento 2 m/s del 75°, ruido de brújula de 1,5°): error < 0,5 m/s en las ventanas buenas
  const E = new VientoBrujula(); const buenas = [];
  simulate().live.forEach((p, i) => { const e = E.añadir(parsearTLM(lineaTLM({ ...p, seq: i + 1, t_ms: Math.round(p.t * 1000) }))); if (e && e.buena) buenas.push(e); });
  assert.ok(buenas.length >= 3, 'hay ventanas con rumbo variado');
  for (const b of buenas) { const de = b.desde_deg * Math.PI / 180, ref = 75 * Math.PI / 180; const err = Math.hypot(b.v * Math.sin(de) - 2 * Math.sin(ref), b.v * Math.cos(de) - 2 * Math.cos(ref)); assert.ok(err < 0.5, `error vectorial ${err.toFixed(2)} m/s: ${JSON.stringify(b)}`); }
});
