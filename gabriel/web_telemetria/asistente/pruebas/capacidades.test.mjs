// Un solo producto, por capacidades: protocolo de la caja (datos con máscara + estado de los sensores), detección
// automática del formato y los baudios del USB, estado de los sensores, qué se puede calcular con ellos,
// simulador con sensores y fallos, referencias en tierra, marcas y análisis con lo recibido.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { montar, json, sesionesEn } from './ayudas.mjs';
import { EntradaUSB, empaquetar, parsearSEN, crc16, toaMs } from '../lib/caja.mjs';
import { GestorSerie } from '../lib/serie.mjs';
import { crearConfig } from '../lib/config.mjs';
import { parsearTLM, DetectorVuelo } from '../lib/vivo.mjs';
import { simulate, simularCaja, lineaTLM } from '../lib/simulador.mjs';
import { comoCalcular, capacidades, notaSensores, EstadoSensores, presentesEn, dispersion, dispersionAngular, nivelDispersion, rumboDespegueCalidad, notaReferencias, UMBRALES_REF, validarRef, refsVacias, fijarRef, deshacerRef, restablecerRef, autoRef, aplicarAuto, calcularReferencias, ReferenciasAuto, analizarVuelo, resumenRefs, tramosMarcados, maniobraAbierta, notaEventos, filtrarRevisionSensores } from '../lib/capacidades.mjs';

const esperar = ms => new Promise(r => setTimeout(r, ms));
const hex = h => Uint8Array.from(h.match(/../g).map(x => parseInt(x, 16)));

test('protocolo de la caja: las tramas del código C (todas las combinaciones de sensores y el estado) dan las mismas líneas en JS', async () => {
  const filas = (await readFile(new URL('./datos/caja_tramas.txt', import.meta.url), 'utf8')).split('\n').filter(l => l && !l.startsWith('#')).map(l => l.split(' | '));
  assert.equal(filas.length, 6);
  assert.equal(crc16(new TextEncoder().encode('123456789')), 0x29B1);
  const lineas = []; const E = new EntradaUSB((l, o) => lineas.push([l, o]));
  // binario a trozos raros, con basura, una trama corrompida y texto de una estación mezclado
  const todo = []; for (const [h] of filas) todo.push(0x00, 0xA7, 0x55, ...hex(h));
  const malo = hex(filas[0][0]); malo[12] ^= 1; todo.push(...malo);
  for (let i = 0; i < todo.length; i += 7) E.meter(Uint8Array.from(todo.slice(i, i + 7)));
  assert.deepEqual(lineas.map(x => x[0]), filas.map(f => f[1])); assert.ok(lineas.every(x => x[1] === 'binario'));
  assert.equal(E.malas, 1); assert.equal(E.formato, 'binario');
  const s = parsearSEN(filas[5][1]);
  assert.equal(s.firmware, '2.0'); assert.equal(s.sensores.mag.dir, '0x0D'); assert.equal(s.sensores.imu.estado, 'no'); assert.equal(s.sensores.gps.edad_s, 0.1);
  // texto de la estación a trozos (con \r\n)
  const T = []; const E2 = new EntradaUSB((l, o) => T.push([l, o]));
  for (const c of ['# hola\r\n$TLM,1,10,0.5,0', '.1,0,0,0,0,0,0,0,1,0,0,12.4,3,9,-50,9\r\n$SD,ESTADO,0\n']) E2.meter(Buffer.from(c));
  assert.deepEqual(T.map(x => x[0]), ['$TLM,1,10,0.5,0.1,0,0,0,0,0,0,0,1,0,0,12.4,3,9,-50,9', '$SD,ESTADO,0']); assert.equal(E2.formato, 'texto');
  // de paquete a trama y vuelta (lo usa el simulador)
  const l2 = []; new EntradaUSB(l => l2.push(l)).meter(empaquetar({ seq: 9, t_ms: 1000, lat: 36.5296, lon: -6.2156, alt: 1.5, gs: 2.5, crs: 90, vz_gps: -0.12, hacc: 0.9, fix: 3, sats: 12, hdg: 90.5, vpil: 4.4 }));
  const p = parsearTLM(l2[0]);
  assert.equal(p.alt, 1.5); assert.equal(p.vz, null); assert.equal(p.vz_gps, -0.12); assert.equal(p.hdg, 90.5); assert.equal(p.vpil, 4.4); assert.equal(p.pitch, null);
  assert.equal(+toaMs(36, 7, 125).toFixed(1), 77.1);
});

test('USB: sin ajustes detecta el formato (texto o tramas) y los baudios (115 200 / 9600); con un LR02 no escribe nada', async () => {
  const c = crearConfig({}); assert.equal(c.receptor, 'auto'); assert.equal(c.baudios, null);
  assert.equal(crearConfig({ LORA_RECEPTOR: 'lr02' }).receptor, 'lr02'); assert.equal(crearConfig({ BAUDIOS: '9600' }).baudios, 9600);
  const abiertos = [];
  const trama = empaquetar({ seq: 1, t_ms: 10, lat: 36.5, lon: -6.2, fix: 3, sats: 9, gs: 0 });
  const fuente = {
    async listar() { return [{ ruta: 'COM3', vendorId: '10c4' }, { ruta: 'COM7', vendorId: '1a86' }]; },
    async abrir(ruta, baudios, cb, onCierre, opc) {
      const x = { ruta, baudios, cb, opc, escrito: [], cerrar: async () => { x.cerrado = true; clearInterval(x.tm); }, escribir: async l => x.escrito.push(l) };
      // COM7 es el LR02 a 9600: a 115 200 solo llega basura; COM3 no manda nada
      if (ruta === 'COM7') x.tm = setInterval(() => cb(baudios === 9600 ? trama : Uint8Array.from([0xF0, 0x0F, 0xA7, 0x13, 0xFE])), 20);
      abiertos.push(x); return x;
    },
  };
  const lineas = [], estados = [];
  const g = new GestorSerie({ obtenerFuente: async () => fuente, puerto: 'auto', onLinea: l => lineas.push(l), onEstado: e => estados.push(e), sondeoMs: 120, reintentoMs: 100000 });
  await g.iniciar();
  assert.deepEqual(abiertos.slice(0, 4).map(x => `${x.ruta}@${x.baudios}`), ['COM3@115200', 'COM3@9600', 'COM7@115200', 'COM7@9600'], 'primero los adaptadores; cada uno a 115 200 y a 9600');
  assert.ok(abiertos.every(x => x.opc.crudo));
  await new Promise(r => setTimeout(r, 80));
  assert.equal(g.estado.conectado, true); assert.equal(g.estado.puerto, 'COM7'); assert.equal(g.estado.baudios, 9600); assert.equal(g.estado.formato, 'binario');
  assert.ok(lineas.length >= 1 && lineas[0].startsWith('$TLM,1,10,'));
  assert.equal(await g.escribir('$CMD,ESTADO'), false); assert.equal(abiertos.at(-1).escrito.length, 0, 'con el LR02, lo escrito saldría por la radio');
  await g.parar();
  // puerto fijo sin datos a 115 200: a los 2 sondeos se prueba a 9600 y se queda
  const ab2 = []; const f2 = { async listar() { return []; }, async abrir(ruta, b, cb) { const x = { b, cerrar: async () => clearInterval(x.tm) }; if (b === 9600) x.tm = setInterval(() => cb(trama), 20); ab2.push(x); return x; } };
  const g2 = new GestorSerie({ obtenerFuente: async () => f2, puerto: 'COM9', onLinea: () => {}, onEstado: () => {}, sondeoMs: 60, reintentoMs: 100000 });
  await g2.iniciar(); await new Promise(r => setTimeout(r, 250));
  assert.deepEqual(ab2.map(x => x.b), [115200, 9600]); assert.equal(g2.estado.formato, 'binario'); await g2.parar();
});

test('capacidades: cada cálculo con lo que hay (todos, solo GPS, GPS + brújula, IMU + baro sin GPS, ninguno)', () => {
  const todos = ['imu', 'baro', 'gps', 'mag', 'ina', 'rc', 'radio'];
  assert.equal(comoCalcular('vz', todos).como, 'barómetro + GPS fusionados');
  assert.equal(comoCalcular('aoa', todos).posible, true);
  const gps = ['gps', 'radio', 'pilas'];
  assert.match(comoCalcular('vz', gps).como, /solo con GPS/); assert.equal(comoCalcular('vz', gps).calidad, 'media');
  assert.equal(comoCalcular('aoa', gps).posible, false); assert.equal(comoCalcular('aoa', gps).texto, 'necesita: IMU');
  assert.match(comoCalcular('planeo', gps).como, /marcas/); assert.equal(comoCalcular('energia', gps).texto, 'necesita: Corriente y tensión');
  assert.match(comoCalcular('viento', ['gps', 'mag']).como, /brújula/);
  const imuBaro = ['imu', 'baro', 'radio'];
  assert.equal(comoCalcular('vz', imuBaro).como, 'solo barómetro'); assert.equal(comoCalcular('actitud', imuBaro).posible, true);
  assert.equal(comoCalcular('posicion', imuBaro).texto, 'necesita: GPS'); assert.equal(comoCalcular('aoa', imuBaro).texto, 'necesita: GPS');
  assert.match(comoCalcular('despegue', imuBaro).como, /barómetro/);
  const nada = capacidades([]); assert.ok(Object.values(nada).every(c => !c.posible));
  const n = notaSensores({ presentes: gps, fallos: [{ k: 'gps', t_s: 42 }] });
  assert.match(n, /NO INSTALADOS en este vuelo[^:]*: IMU \(BMI160\), Barómetro/); assert.match(n, /no lo marques como aviso ni error/); assert.match(n, /no inventes/); assert.match(n, /Ángulo de ataque \(necesita: IMU\)/); assert.match(n, /falló en vuelo a los 42 s/);
});

test('estado de los sensores: con el estado de la caja, deducido de los datos (cajas antiguas) y fallo en vuelo', () => {
  // datos antiguos sin $SEN: se deduce lo que hay
  const E = new EstadoSensores(); let t = 0;
  const pq = o => ({ seq: ++t, t_ms: t * 500, alt: 10, vz: 0.1, gs: 12, crs: 90, lat: 36.5, lon: -6.2, fix: 3, sats: 12, pitch: 2, roll: 0, nz: 1, ax: 0, thr: 50, ele: 0, vbat: 12, rssi: -60, snr: 9, ...o });
  for (let i = 0; i < 10; i++) E.añadir(pq({}), t * 0.5);
  let T = E.todos(t * 0.5), est = k => T.lista.find(x => x.k === k);
  assert.deepEqual(T.presentes.sort(), ['baro', 'gps', 'imu', 'ina', 'radio', 'rc']); assert.equal(T.deCaja, false);
  assert.equal(est('mag').estado, 'no'); assert.match(est('mag').porque, /deducido/);
  assert.ok(est('gps').hz > 1.5 && est('gps').hz < 2.5, `hz ${est('gps').hz}`); assert.equal(est('gps').detalle.sats, 12); assert.equal(est('radio').detalle.rssi, -60);
  // el GPS deja de dar datos en vuelo (el resto sigue): fallo y aviso
  let avisos = [];
  for (let i = 0; i < 14; i++) avisos = avisos.concat(E.añadir(pq({ lat: null, lon: null, gs: null, crs: null, fix: 0, sats: 0 }), t * 0.5));
  T = E.todos(t * 0.5); est = k => T.lista.find(x => x.k === k);
  assert.equal(est('gps').estado, 'fallos'); assert.match(est('gps').porque, /dejó de dar datos/);
  assert.deepEqual(avisos.map(a => a.k), ['gps']); assert.equal(T.fallos.length, 1);
  // con el estado de la caja: lo no detectado es «no» aunque nunca haya llegado; los fallos los dice la caja
  const E2 = new EstadoSensores();
  E2.añadirEstadoCaja(parsearSEN('$SEN,1,1000,2.0,4.40,3,12,imu=no//0/,baro=ok/0.1/0/76,gps=ok/0.1/0/,mag=fallo/9.5/17/0D,ina=no//0/,sd=ok/0.1/0/,pilas=ok/0.0/0/'), 1);
  for (let i = 0; i < 4; i++) E2.añadir({ seq: i, t_ms: 1000 + i * 500, alt: 3, vz: 0, lat: 36.5, lon: -6.2, gs: 0, fix: 3, sats: 12, vpil: 4.4 }, 1 + i * 0.5);
  const T2 = E2.todos(3); const e2 = k => T2.lista.find(x => x.k === k);
  assert.equal(T2.deCaja, true); assert.equal(T2.firmware, '2.0');
  assert.equal(e2('imu').estado, 'no'); assert.equal(e2('mag').estado, 'fallos'); assert.equal(e2('mag').detalle.dir, '0x0D'); assert.equal(e2('mag').detalle.errores, 17);
  assert.equal(e2('sd').estado, 'ok'); assert.equal(e2('baro').estado, 'ok'); assert.equal(e2('pilas').ultimo, '4.4 V');
});

test('simulador con sensores: quita los que no hay, el que falla deja de llegar y la caja lo marca; el detector sigue', () => {
  const live = simulate().live;
  const { paquetes: A } = simularCaja(live, { sensores: { imu: false, baro: false, ina: false, rc: false }, previo_s: 40 });
  assert.ok(A.every(p => p.pitch == null && p.vz == null && p.thr == null && p.ibat == null && Number.isFinite(p.vz_gps)));
  assert.ok(A[0].t === 0 && A.find(p => p.t >= 40).gs < 1, '40 s quieto antes');
  assert.deepEqual(presentesEn(A.map((p, i) => parsearTLM(lineaTLM({ ...p, seq: i + 1, t_ms: Math.round(p.t * 1000) })))).sort(), ['gps', 'mag', 'pilas', 'radio']);
  let desp = null, vuelo = null;
  const d = new DetectorVuelo({ onDespegue: x => { desp = x; }, onAterrizaje: v => { vuelo = v; } });
  A.forEach((p, i) => d.añadir(parsearTLM(lineaTLM({ ...p, seq: i + 1, t_ms: Math.round(p.t * 1000) })))); d.forzar('fin');
  assert.ok(desp && desp.t_ms > 40000 && vuelo, 'despega y aterriza solo con GPS');
  const { paquetes: B, estados } = simularCaja(live, { fallo: { k: 'gps', t_s: 60 } });
  assert.ok(B.find(p => Math.abs(p.t - 59.5) < 0.02).lat != null && B.find(p => Math.abs(p.t - 60.5) < 0.02).lat == null, 'el GPS falla a los 60 s');
  const s60 = parsearSEN(estados.find(e => e.t === 65).linea(1, 65000));
  assert.equal(s60.sensores.gps.estado, 'fallo'); assert.equal(parsearSEN(estados[0].linea(1, 0)).sensores.gps.estado, 'ok');
  const { estados: E0 } = simularCaja(live, { sensores: { imu: false, baro: false, gps: false, mag: false, ina: false, rc: false, sd: false, pilas: false } });
  assert.ok(Object.values(parsearSEN(E0[0].linea(1, 0)).sensores).every(s => s.estado === 'no'), 'ninguno');
});

test('referencias: validación, fijar a mano/sensor, auto por fila, deshacer y restablecer individuales', () => {
  assert.deepEqual(validarRef('casa', '36,52960, -6,21560'), { ok: true, valor: [36.5296, -6.2156] }, 'también con coma decimal');
  assert.deepEqual(validarRef('casa', '36.5296, -6.2156'), { ok: true, valor: [36.5296, -6.2156] });
  assert.equal(validarRef('casa', [95, 0]).ok, false);
  assert.equal(validarRef('rumbo_pista', 361).ok, false); assert.deepEqual(validarRef('rumbo_pista', '75'), { ok: true, valor: 75 }); assert.deepEqual(validarRef('rumbo_pista', 360), { ok: true, valor: 0 });
  assert.equal(validarRef('alt0', 'abc').ok, false); assert.deepEqual(validarRef('alt0', '12,4'), { ok: true, valor: 12.4 });
  assert.equal(validarRef('qfe', 700).ok, false); assert.equal(validarRef('nada', 1).ok, false);
  assert.equal(validarRef('t0', { hora: '2026-11-28T10:15:00Z' }).hora, '2026-11-28T10:15:00.000Z');
  let e = refsVacias();
  assert.equal(e.auto.alt0, true); assert.equal(e.auto.casa, true); assert.equal(e.auto.t0, true); assert.equal(e.auto.ibat0, false); assert.equal(e.auto.actitud, false);
  assert.equal(resumenRefs(e).texto, 'sin fijar');
  e = fijarRef(e, 'alt0', { valor: 2.1, origen: 'sensor', calidad: { sd: 0.4, n: 10 }, ahora: '2026-11-28T10:00:00Z' });
  assert.equal(e.auto.alt0, true, 'tomarla del sensor no apaga el auto');
  e = fijarRef(e, 'alt0', { valor: 3, origen: 'manual', ahora: '2026-11-28T10:01:00Z' });
  assert.equal(e.auto.alt0, false, 'a mano apaga el auto de ESA fila'); assert.equal(e.auto.casa, true);
  e = deshacerRef(e, 'alt0'); assert.equal(e.items.alt0.valor, 2.1); assert.equal(e.items.alt0.origen, 'sensor');
  e = restablecerRef(e, 'alt0'); assert.equal(e.items.alt0, undefined);
  e = deshacerRef(e, 'alt0'); assert.equal(e.items.alt0.valor, 2.1);
  e = deshacerRef(deshacerRef(e, 'alt0'), 'alt0'); assert.equal(e.items.alt0, undefined, 'hasta el principio');
  e = autoRef(e, 'alt0', true);
  // automático: solo las filas con «auto» encendido
  const P = Array.from({ length: 12 }, (_, i) => ({ t_ms: i * 1000, alt: 2 + (i % 2) * 0.2, lat: 36.5, lon: -6.2, fix: 3, sats: 12, hacc: 1.2, gs: 0.1 }));
  const calc = calcularReferencias(P, { segundos: 10 });
  assert.equal(calc.items.actitud.disponible, false); assert.match(calc.items.actitud.motivo, /sin IMU/); assert.match(calc.items.ibat0.motivo, /INA219/);
  e = autoRef(e, 'casa', false);
  const r = aplicarAuto(e, calc, '2026-11-28T10:05:00Z');
  assert.deepEqual(r.fijadas.sort(), ['alt0', 't0']); assert.equal(r.estado.items.alt0.origen, 'auto'); assert.equal(r.estado.items.casa, undefined);
  assert.match(resumenRefs(r.estado, () => '11:05').texto, /algunas fijadas \(auto, 11:05\)/);
});

test('referencias automáticas: fijo bueno y quieto 25 s; no con mala precisión ni moviéndose; una vez por estancia en el suelo', () => {
  const RA = new ReferenciasAuto();
  const p = (t, o = {}) => ({ t_ms: t * 1000, alt: 2, lat: 36.5, lon: -6.2, fix: 3, sats: 12, hacc: 1.5, gs: 0.1, ...o });
  for (let t = 0; t < 40; t++) assert.equal(RA.añadir(p(t, { hacc: 4 })), null, 'hAcc 4 m: no');
  for (let t = 40; t < 60; t++) assert.equal(RA.añadir(p(t, { gs: t === 50 ? 0.9 : 0.1 })), null);
  let r = null; for (let t = 60; t < 90 && !r; t++) r = RA.añadir(p(t));
  assert.ok(r && r.items.alt0.disponible && r.quieto);
  assert.equal(RA.añadir(p(91)), null, 'ya hecho');
  RA.añadir(p(92), true); RA.rearmar();
  let r2 = null; for (let t = 100; t < 130 && !r2; t++) r2 = RA.añadir(p(t));
  assert.ok(r2, 'después de aterrizar, otra vez');
});

test('análisis con lo recibido: planeo marcado (L/D), pérdida marcada, C_Lmax = 2W/(ρV²S) y lo que no se puede calcular', () => {
  const P = []; let t = 0, seq = 0;
  const pq = (o) => P.push({ seq: ++seq, t_ms: t * 1000, fix: 3, sats: 12, lat: 36.5, lon: -6.2 + t * 1e-5, crs: 90, hacc: 1.2, ...o });
  for (; t < 20; t++) pq({ alt: 0, gs: 0, vz_gps: 0 });
  for (let k = 0; k < 6; k++, t++) pq({ alt: 0, gs: 2 + k * 2, vz_gps: 0 });          // carrera
  for (let k = 0; k < 30; k++, t++) pq({ alt: 2 + k * 2, gs: 14, vz_gps: 2 });          // subida
  const tPlaneo = t;
  for (let k = 0; k < 15; k++, t++) pq({ alt: 60 - k, gs: 10, vz_gps: -1 });           // planeo: L/D = 10
  const tPerdida = t;
  for (let k = 0; k < 4; k++, t++) pq({ alt: 45 - k * 2, gs: [9, 8, 7.5, 9][k], vz_gps: -2 });
  for (let k = 0; k < 20; k++, t++) pq({ alt: Math.max(0, 37 - k * 2), gs: 10, vz_gps: -2 });
  for (let k = 0; k < 10; k++, t++) pq({ alt: 0, gs: 0, vz_gps: 0 });
  const marcas = [{ t_ms: tPlaneo * 1000, etiqueta: 'Motor parado / Planeo' }, { t_ms: tPerdida * 1000, etiqueta: 'Pérdida' }, { t_ms: (tPerdida + 5) * 1000, etiqueta: 'Otro', nota: 'aproximación' }];
  const a = analizarVuelo(P, { alt0: 0, masa_kg: 3.2, superficie_m2: 0.42, rho: 1.2, marcas });
  assert.deepEqual(a.sensores.sort(), ['gps', 'radio']); assert.equal(a.calculos.aoa.posible, false); assert.ok(a.avisos.some(x => /Ángulo de ataque: no se puede calcular \(necesita: IMU\)/.test(x)));
  assert.match(a.fuente_vz, /solo con GPS/);
  assert.ok(a.t_despegue_s >= 20 && a.t_despegue_s <= 26, `despegue ${a.t_despegue_s}`);
  assert.equal(a.planeos.length, 1); assert.equal(a.planeos[0].como, 'marcado (hasta siguiente marca)'); assert.equal(a.planeos[0].ld, 10);
  assert.equal(a.v_perdida_ms, 7.5); assert.match(a.v_perdida_como, /marcada/);
  assert.equal(a.cl_max, +(2 * 3.2 * 9.80665 / (1.2 * 7.5 ** 2 * 0.42)).toFixed(2));
  assert.equal(a.maniobras.length, 3); assert.equal(a.enlace.perdidos_pct, 0);
  // tramos contiguos: el planeo termina cuando se marca la siguiente maniobra («Vuelo normal» incluido)
  const b = analizarVuelo(P, { alt0: 0, marcas: [{ t_ms: tPlaneo * 1000, etiqueta: 'Motor parado / Planeo' }, { t_ms: (tPlaneo + 8) * 1000, etiqueta: 'Vuelo normal' }] });
  assert.equal(b.planeos[0].como, 'marcado (hasta siguiente marca)'); assert.ok(b.planeos[0].t_fin_s - b.planeos[0].t_ini_s <= 7.1);
  assert.equal(b.maniobras[1].etiqueta, 'Vuelo normal'); assert.ok(b.maniobras[1].t_fin_s > b.maniobras[1].t_s, 'el último tramo se cierra en el aterrizaje');
  assert.equal(maniobraAbierta([{ t_ms: 1, etiqueta: 'Motor parado / Planeo' }]).etiqueta, 'Motor parado / Planeo');
  assert.equal(maniobraAbierta([{ t_ms: 1, etiqueta: 'Motor parado / Planeo' }, { t_ms: 5, etiqueta: 'Vuelo normal' }]).etiqueta, 'Vuelo normal');
  assert.equal(maniobraAbierta([{ t_ms: 1, etiqueta: 'Círculo izq.' }, { t_ms: 5, etiqueta: 'Aterrizaje' }]), null, 'el aterrizaje cierra el tramo');
  const TT = tramosMarcados([{ t_ms: 0, etiqueta: 'Despegue' }, { t_ms: 1000, etiqueta: 'Círculo izq.' }, { t_ms: 9000, etiqueta: 'Pérdida' }, { t_ms: 12000, etiqueta: 'Vuelo normal' }]);
  assert.deepEqual(TT.map(x => [x.ini_ms, x.fin_ms, x.maniobra]), [[1000, 9000, true], [9000, 12000, true], [12000, null, false]], 'contiguos, sin huecos ni solapes');
  assert.ok(a.avisos.some(x => /Sin viento/.test(x)));
});

test('API: referencias (solo portátil o PIN, validación, por fila, difundidas), marcas, simulación con sensores y fallo, y sensores del vuelo', async () => {
  const s = await montar({ env: { PIN_IA: '4321' } });
  const movil = { 'x-ip-prueba': '192.168.43.9' };
  try {
    const ws = new WebSocket(s.base.replace('http', 'ws') + '/ws'); const msgs = []; ws.onmessage = e => msgs.push(String(e.data)); await new Promise(r => { ws.onopen = r; });
    for (let i = 0; i < 50 && !msgs.length; i++) await esperar(10);
    const hola = JSON.parse(msgs[0]); assert.equal(hola.tipo, 'hola'); assert.ok(hola.refs && hola.refs.auto.alt0);
    // permisos
    assert.equal((await s.pedir('/api/referencias', json({ accion: 'fijar', k: 'alt0', valor: 3 }, movil))).status, 401);
    assert.equal((await s.pedir('/api/referencias', json({ accion: 'fijar', k: 'alt0', valor: 3 }, { ...movil, 'x-ucaair-pin': '4321' }))).status, 200);
    // validación
    const mal = await s.pedir('/api/referencias', json({ accion: 'fijar', k: 'rumbo_pista', valor: 400 }));
    assert.equal(mal.status, 400); assert.match((await mal.json()).error, /entre 0 y 360/);
    let r = await (await s.pedir('/api/referencias', json({ accion: 'fijar', k: 'casa', valor: '36.53, -6.2156' }))).json();
    assert.deepEqual(r.refs.items.casa.valor, [36.53, -6.2156]); assert.equal(r.refs.auto.casa, false, 'a mano apaga su auto');
    r = await (await s.pedir('/api/referencias', json({ accion: 'deshacer', k: 'casa' }))).json(); assert.equal(r.refs.items.casa, undefined);
    r = await (await s.pedir('/api/referencias', json({ accion: 'auto', k: 'casa', activo: true }))).json(); assert.equal(r.refs.auto.casa, true);
    r = await (await s.pedir('/api/referencias', json({ accion: 'restablecer', k: 'alt0' }))).json(); assert.equal(r.refs.items.alt0, undefined);
    r = await (await s.pedir('/api/referencias', json({ accion: 'auto', k: 'alt0', activo: true }))).json();
    assert.ok(msgs.some(m => m.includes('"tipo":"referencias"')), 'se difunde a todos');
    // marcas: sin datos todavía no hay hora
    assert.equal((await s.pedir('/api/marcas', json({ etiqueta: 'Planeo' }))).status, 409);
    // simulación solo GPS: las referencias se fijan solas (altura, casa, hora 0) y al despegar se congelan
    await s.pedir('/api/admin/grabacion', json({ activa: true }));
    s.a.empezarSimulacion(50, { sensores: { imu: false, baro: false, ina: false, rc: false, sd: false }, previo_s: 40, fallo: { k: 'mag', t_s: 60 } });
    let fijadas = null;
    for (let i = 0; i < 200 && !fijadas; i++) { await esperar(25); fijadas = msgs.map(m => (m[0] === '{' ? JSON.parse(m) : null)).find(m => m && m.tipo === 'referencias' && m.auto); }
    assert.ok(fijadas, 'fijado automático'); assert.deepEqual(fijadas.fijadas.sort(), ['alt0', 'casa', 't0']);
    assert.ok(Math.abs(fijadas.refs.items.alt0.valor) < 1.5, `altura del suelo ${fijadas.refs.items.alt0.valor}`);
    assert.ok(msgs.some(m => m.startsWith('$SEN,')), 'el estado de la caja llega a todos');
    // marca del ayudante (móvil con PIN) en pleno vuelo
    for (let i = 0; i < 200 && !msgs.some(m => m.includes('"fase":"aire"')); i++) await esperar(20);
    const mk = await (await s.pedir('/api/marcas', json({ etiqueta: 'Círculo izq.', nota: 'viento' }, { ...movil, 'x-ucaair-pin': '4321' }))).json();
    assert.equal(mk.etiqueta, 'Círculo izq.'); assert.equal(mk.quien, 'móvil');
    assert.equal((await s.pedir('/api/referencias', json({ accion: 'fijar', k: 'alt0', valor: 1 }))).status, 409, 'congeladas en el aire');
    for (let i = 0; i < 400 && s.a.simulacion().activa; i++) await esperar(25);
    await esperar(200);
    const [pe] = await (await s.pedir('/api/pendientes')).json();
    assert.deepEqual(pe.sensores.presentes.sort(), ['gps', 'mag', 'pilas', 'radio']); assert.equal(pe.sensores.deCaja, true);
    assert.deepEqual(pe.sensores.fallos.map(f => f.k), ['mag'], 'la brújula falló en vuelo');
    assert.equal(pe.capacidades.aoa.posible, false); assert.match(pe.sensores.nota, /NO INSTALADOS en este vuelo[^:]*: IMU/);
    assert.ok(pe.analisisVivo && pe.analisisVivo.enlace.hz > 1.5);
    assert.equal(pe.marcas.length, 1); assert.equal(pe.referencias.items.alt0.origen, 'auto');
    assert.ok(pe.referencias.items.rumbo_pista && Math.abs(pe.referencias.items.rumbo_pista.valor - 75) < 15, 'rumbo de pista del despegue');
    assert.ok(pe.m.altura_max_m > 60 && pe.m.altura_max_m < 130, `altura máx ${pe.m.altura_max_m}`);
    const ses = await sesionesEn(s.dir); const txt = await readFile(join(s.dir, 'vuelos', ...ses[0].split('/')), 'utf8');
    assert.match(txt, /^# REF \{/m); assert.match(txt, /^# MARCA \{.*Círculo izq\./m);
    ws.close();
  } finally { await s.cerrar(); }
});

test('planeo automático por la corriente del INA219 (motor parado) y v_z fusionada con barómetro', () => {
  const P = []; let t = 0;
  const pq = o => P.push({ seq: ++t, t_ms: t * 1000, fix: 3, sats: 12, lat: 36.5, lon: -6.2 + t * 1e-5, crs: 90, gs: 12, ...o });
  for (let k = 0; k < 10; k++) pq({ alt: 0, gs: 0, vz: 0, vz_gps: 0, ibat: 0.3 });
  for (let k = 0; k < 20; k++) pq({ alt: 2 + 3 * k, vz: 3, vz_gps: 3, ibat: 15 });
  for (let k = 0; k < 15; k++) pq({ alt: 60 - 1.2 * k, vz: -1.2, vz_gps: -1.2, ibat: 0.4 });  // motor parado: L/D 10
  for (let k = 0; k < 15; k++) pq({ alt: 42 - 1.2 * k, vz: -1.2, vz_gps: -1.2, ibat: 6 });    // con motor: no es planeo
  const a = analizarVuelo(P, {});
  assert.equal(a.fuente_vz, 'barómetro + GPS fusionados');
  assert.equal(a.planeos.length, 1); assert.match(a.planeos[0].como, /corriente/); assert.equal(a.planeos[0].ld, 10);
});

test('solo GPS (sin acelerador ni corriente): los descensos no cuentan como planeo ni dan L/D máx.', () => {
  const P = []; let t = 0;
  const pq = o => P.push({ seq: ++t, t_ms: t * 1000, fix: 3, sats: 12, lat: 36.5, lon: -6.2 + t * 1e-5, crs: 90, gs: 12, ...o });
  for (let k = 0; k < 10; k++) pq({ alt: 0, gs: 0, vz_gps: 0 });
  for (let k = 0; k < 20; k++) pq({ alt: 2 + 3 * k, vz_gps: 3 });
  for (let k = 0; k < 15; k++) pq({ alt: 60 - 1.2 * k, vz_gps: -1.2 });
  const a = analizarVuelo(P, {});
  assert.ok(a.planeos.length >= 1); assert.ok(a.planeos.every(p => p.fiable === false)); assert.match(a.planeos[0].como, /motor desconocido/);
  assert.equal(a.ld_max, undefined); assert.match(a.ld_nota, /no sirven como L\/D/);
});

test('revisión de la IA: se quitan los avisos que solo dicen que faltan sensores no instalados (el del primer vuelo real)', () => {
  const sens = { presentes: ['gps', 'radio', 'pilas'], fallos: [] };
  const items = [
    { clave: 'general', nivel: 'error', motivo: 'La caja no detectó al arrancar la IMU, el barómetro, la brújula, el INA219 ni la microSD, y no llegan mandos. Aun así, el vuelo figura como «esperando la SD», que probablemente no existirá.', sugerencia: 'Revisar alimentación, bus I2C, microSD y cable del receptor.' },
    { clave: 'paquetes_perdidos_pct', nivel: 'aviso', motivo: 'El 8,6 % no parece pérdida aleatoria: huecos cada 10 s.', sugerencia: 'Buscar una tarea cada 10 s.' },
    { clave: 'altura_max_m', nivel: 'aviso', motivo: 'La altura GPS en tierra deriva: los 61,6 m pueden tener un error de varios metros.', sugerencia: 'Recuperar el BMP280.' },
    { clave: 'bateria_min_v', nivel: 'aviso', motivo: 'No hay datos de batería.', sugerencia: '' },
  ];
  const r = filtrarRevisionSensores(items, sens);
  assert.equal(r.quitados, 2); assert.deepEqual(r.items.map(x => x.clave), ['paquetes_perdidos_pct', 'altura_max_m']);
  // si el sensor FALLÓ en vuelo (estaba instalado), el aviso se queda
  const r2 = filtrarRevisionSensores([{ clave: 'general', nivel: 'error', motivo: 'La brújula no da datos desde t = 90 s.', sugerencia: '' }], { presentes: ['gps'], fallos: [{ k: 'mag' }] });
  assert.equal(r2.items.length, 1);
  // sin información de sensores no se quita nada
  assert.equal(filtrarRevisionSensores(items, null).items.length, 4);
});

test('eventos: modo automático / manual (portátil o PIN, guardado y difundido), editar y borrar eventos manuales, y el análisis usa los manuales', async () => {
  const s = await montar({ env: { PIN_IA: '4321' } });
  const movil = { 'x-ip-prueba': '192.168.43.9' };
  try {
    const ws = new WebSocket(s.base.replace('http', 'ws') + '/ws'); const msgs = []; ws.onmessage = e => msgs.push(String(e.data)); await new Promise(r => { ws.onopen = r; });
    for (let i = 0; i < 50 && !msgs.length; i++) await esperar(10);
    assert.equal(JSON.parse(msgs[0]).eventosModo, 'auto', 'por defecto, automático');
    assert.equal((await s.pedir('/api/eventos/modo', json({ modo: 'manual' }, movil))).status, 401);
    assert.equal((await s.pedir('/api/eventos/modo', json({ modo: 'raro' }))).status, 400);
    assert.equal((await (await s.pedir('/api/eventos/modo', json({ modo: 'manual' }, { ...movil, 'x-ucaair-pin': '4321' }))).json()).modo, 'manual');
    await esperar(50); assert.ok(msgs.some(m => m.includes('"tipo":"eventos_modo"') && m.includes('manual')), 'difundido');
    assert.equal((await (await s.pedir('/api/ajustes')).json()).eventosModo, 'manual', 'guardado en ajustes.json (todo el equipo)');
    const m = await (await s.pedir('/api/marcas', json({ etiqueta: 'Motor parado / Planeo', t_ms: 5000, origen: 'sugerencia' }))).json();
    assert.equal(m.origen, 'sugerencia');
    const e = await (await s.pedir('/api/marcas/' + m.id, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ etiqueta: 'Círculo izq.', nota: 'corregido' }) })).json();
    assert.equal(e.etiqueta, 'Círculo izq.'); assert.equal(e.nota, 'corregido');
    assert.equal((await s.pedir('/api/marcas/' + m.id, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ etiqueta: 'Nada' }) })).status, 400);
    assert.equal((await s.pedir('/api/marcas/' + m.id, { method: 'DELETE' })).status, 200);
    assert.equal((await (await s.pedir('/api/marcas')).json()).length, 0);
    ws.close();
  } finally { await s.cerrar(); }
  assert.match(notaEventos('manual', [{ origen: 'manual' }, { origen: 'sugerencia' }]), /MANUAL.*1 a mano, 1 sugerencias/);
  assert.match(notaEventos('auto', []), /AUTOMÁTICO/);
});

test('dispersión de las referencias: estable, ruidosa, con deriva, con salto y ángulos cerca de 0/360°', () => {
  const t = Array.from({ length: 20 }, (_, i) => i);
  const ruido = i => (i % 2 ? 1 : -1); // σ ≈ 1
  const mk = (f, fuente = 'GPS') => { const v = t.map(f); return { ...dispersion(v, t), fuente }; };
  const estable = mk(i => 12 + 0.3 * ruido(i));
  assert.equal(nivelDispersion('alt0', estable).nivel, 'ok');
  const ruidosa = mk(i => 12 + 2.5 * ruido(i));
  assert.equal(nivelDispersion('alt0', ruidosa).nivel, 'aviso', JSON.stringify(ruidosa)); // σ ≈ 2,6 m
  const muyRuidosa = mk(i => 12 + 4.5 * ruido(i));
  assert.equal(nivelDispersion('alt0', muyRuidosa).nivel, 'peligro');
  const deriva = mk(i => 12 + 0.1 * i);   // 1,9 m en 19 s, σ pequeño: es tendencia, no ruido
  assert.ok(deriva.sd < 2 && deriva.deriva > 1.8); assert.equal(nivelDispersion('alt0', deriva).nivel, 'aviso'); assert.match(nivelDispersion('alt0', deriva).motivos[0], /deriva 1,9/);
  const salto = mk(i => (i < 12 ? 12 : 24));
  assert.equal(salto.rango, 12); assert.equal(nivelDispersion('alt0', salto).nivel, 'peligro');
  assert.equal(nivelDispersion('alt0', { ...mk(i => 12 + 0.8 * ruido(i)), fuente: 'barómetro' }).nivel, 'aviso', 'con barómetro los umbrales son menores');
  assert.equal(salto.muestras.length, 20); assert.ok(dispersion(Array(200).fill(1)).muestras.length <= 40);
  // ángulos: 358°…2° es un rumbo estable (no σ = 200°)
  const a = dispersionAngular([358, 359, 0, 1, 2, 359.5, 0.5]);
  assert.ok(a.media < 1 || a.media > 359); assert.ok(a.sd < 2); assert.equal(nivelDispersion('rumbo_pista', a).nivel, 'ok');
  assert.equal(nivelDispersion('rumbo_pista', dispersionAngular([350, 20, 340, 30, 0])).nivel, 'aviso');
  assert.equal(nivelDispersion('rumbo_pista', dispersionAngular([300, 60, 10, 90, 330])).nivel, 'peligro');
  const rb = rumboDespegueCalidad([358, 359, 1, 2, 0].map((c, i) => ({ crs: c, gs: 5 + i })));
  assert.ok(rb.valor === 0 || rb.valor === 359 || rb.valor === 1); assert.equal(rb.calidad.nivel, 'ok');
  assert.ok(UMBRALES_REF.casa.peligro.sd > UMBRALES_REF.casa.aviso.sd);
});

test('automático con dispersión peligrosa: no se aplica en silencio, deja la anterior y pide revisar; aceptarla queda marcado', () => {
  const P = Array.from({ length: 12 }, (_, i) => ({ t_ms: i * 1000, alt: i < 6 ? 2 : 14, lat: 36.5, lon: -6.2, fix: 3, sats: 12, hacc: 1.2, gs: 0.1 }));
  let e = fijarRef(refsVacias(), 'alt0', { valor: 1.5, origen: 'sensor' });
  e = autoRef(e, 'alt0', true);
  const calc = calcularReferencias(P, { segundos: 12 });
  assert.equal(calc.items.alt0.nivel, 'peligro');
  const r = aplicarAuto(e, calc);
  assert.deepEqual(r.rechazadas, ['alt0']); assert.ok(r.fijadas.includes('casa'));
  assert.equal(r.estado.items.alt0.valor, 1.5, 'se queda la anterior'); assert.ok(r.estado.revisar.alt0);
  assert.equal(resumenRefs(r.estado).texto, 'revisar');
  assert.match(notaReferencias(r.estado), /DESCARTÓ por dispersión/);
  // el usuario la acepta igualmente (desde el sensor con la misma calidad)
  const e2 = fijarRef(r.estado, 'alt0', { valor: calc.items.alt0.valor, origen: 'sensor', calidad: { ...calc.items.alt0, disponible: undefined } });
  assert.equal(e2.items.alt0.aceptadaConDispersion, true); assert.equal(e2.revisar.alt0, undefined);
  assert.match(notaReferencias(e2), /ACEPTADA CON DISPERSIÓN ALTA/);
  // a mano: sin marca de dispersión
  assert.equal(fijarRef(e2, 'alt0', { valor: 2, origen: 'manual' }).items.alt0.aceptadaConDispersion, undefined);
});

test('descarga de la grabación a bordo: separa el volcado DUMP aunque haya otras líneas', async () => {
  const { extraerVolcado } = await import('../../firmware/ucaair_caja_avion/descargar_vuelo.mjs');
  const v = extraerVolcado('# GPS: fijo 3\r\n#UCAG-DUMP-INICIO 2\r\n$TLM,1,100,,,0.00,,,,,,,,,,,0,3,,,,,,,,\r\n# Brújula\r\n$TLM,2,300,1.0,,1.00,,,,,,,,,,,3,9,,,,,,,,4.40\r\n#UCAG-DUMP-FIN 2\r\n');
  assert.equal(v.completo, true); assert.equal(v.esperadas, 2); assert.equal(v.lineas.length, 2); assert.equal(parsearTLM(v.lineas[1]).vpil, 4.4);
  assert.equal(extraerVolcado('#UCAG-DUMP-INICIO 5\n$TLM,1,1,').completo, false);
});
