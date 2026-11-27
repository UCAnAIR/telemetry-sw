import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { montar, json, leerSSE, contexto } from './ayudas.mjs';
import { DetectorVuelo, parsearTLM, resultadosVivo } from '../lib/vivo.mjs';
import { simulate, lineaTLM, SimulacionEnVivo } from '../lib/simulador.mjs';

const esperar = ms => new Promise(r => setTimeout(r, ms));
/** Líneas $TLM del vuelo simulado (con 15 s parado al final), perdiendo los paquetes que diga «perder». */
function lineasSim(perder = i => (i + 1) % 37 === 0, ruido = 0) {
  const { live } = simulate(); const u = live[live.length - 1];
  const L = live.concat(Array.from({ length: 30 }, (_, k) => ({ ...u, t: u.t + 0.5 * (k + 1), gs: 0, vz: 0, thr: 0 })));
  let a = 12345; const rnd = () => { a = (a * 1103515245 + 12345) % 2 ** 31; return a / 2 ** 31 - 0.5; };
  return L.map((p, i) => perder(i) ? null : lineaTLM({ ...p, alt: p.alt + ruido * rnd(), gs: Math.max(0, p.gs + ruido * rnd()), seq: i + 1, t_ms: Math.round(p.t * 1000) })).filter(Boolean);
}

test('detector: un despegue y un aterrizaje, aunque se pierda 1 de cada 4 paquetes y haya ruido', () => {
  for (const [perder, ruido] of [[i => (i + 1) % 37 === 0, 0], [i => i % 4 === 1, 0.6], [i => (i > 40 && i < 52), 0.3]]) {
    const ev = [];
    const d = new DetectorVuelo({ onDespegue: x => ev.push(['despegue', x.t_ms]), onAterrizaje: x => ev.push(['aterrizaje', x.motivo, x.paquetes.length]) });
    for (const l of lineasSim(perder, ruido)) d.añadir(parsearTLM(l));
    assert.equal(ev.length, 2, JSON.stringify(ev));
    assert.equal(ev[0][0], 'despegue'); assert.ok(ev[0][1] >= 7000 && ev[0][1] <= 13000, 'despegue hacia t = 7,5 s: ' + ev[0][1]);
    assert.deepEqual(ev[1].slice(0, 2), ['aterrizaje', 'aterrizaje']);
  }
});

test('detector: rodar por la pista, un pico suelto o el ruido del barómetro no son un despegue', () => {
  const ev = []; const d = new DetectorVuelo({ onDespegue: () => ev.push('d') });
  let seq = 0;
  const p = (t, alt, gs) => d.añadir({ seq: ++seq, t_ms: t * 1000, alt, gs, vz: 0, fix: 3, lat: 36.5, lon: -6.2 });
  for (let t = 0; t < 30; t += 0.5) p(t, 0.2 + 0.8 * Math.sin(t * 3), t > 10 && t < 20 ? 4 : 0); // rodando a 4 m/s, barómetro ±0,8 m
  p(30.5, 0.1, 9); p(31, 0.1, 0); p(31.5, 0.1, 0);                                          // un solo paquete raro a 9 m/s
  assert.deepEqual(ev, []);
  assert.equal(d.fase, 'tierra');
});

test('detector: si la caja deja de emitir en el aire, se cierra el vuelo como «enlace perdido»', () => {
  const ev = []; const d = new DetectorVuelo({ onAterrizaje: x => ev.push(x.motivo) });
  const L = lineasSim().slice(0, 150); for (const l of L) d.añadir(parsearTLM(l));
  assert.equal(d.fase, 'aire');
  d.comprobarSilencio(60000); assert.deepEqual(ev, []);
  d.comprobarSilencio(130000); assert.deepEqual(ev, ['enlace perdido']);
});

test('resultados del vivo del vuelo simulado: cerca de la SD', () => {
  let fin = null; const d = new DetectorVuelo({ onAterrizaje: x => { fin = x; } });
  for (const l of lineasSim()) d.añadir(parsearTLM(l));
  const r = resultadosVivo(fin.paquetes, fin.alt0);
  assert.ok(Math.abs(r.duracion_vuelo_s - 160) < 6, 'duración ' + r.duracion_vuelo_s);
  assert.ok(Math.abs(r.altura_max_m - 95) < 3, 'altura ' + r.altura_max_m);
  assert.ok(r.dist_despegue_gps_m > 10 && r.dist_despegue_gps_m < 35, 'despegue GPS ' + r.dist_despegue_gps_m);
  assert.ok(Math.abs(r.paquetes_perdidos_pct - 2.7) < 1, 'pérdidas ' + r.paquetes_perdidos_pct);
  assert.ok(r.distancia_recorrida_m > 1000);
});

test('al aterrizar: «vuelo pendiente de SD» con resumen de la IA en cola sin internet; vuelve internet y se hace', async () => {
  const s = await montar({ internet: false, guion: [{ herramientas: [{ name: 'get_vuelo', input: {} }] }, { texto: '**Resumen** del vuelo en vivo.' }] });
  try {
    const ws = new WebSocket(s.base.replace('http', 'ws') + '/ws'); const msgs = []; ws.onmessage = e => msgs.push(String(e.data)); await new Promise(r => { ws.onopen = r; });
    for (const l of lineasSim()) s.serie.enviar(l);
    await esperar(150);
    const pend = await (await s.pedir('/api/pendientes')).json();
    assert.equal(pend.length, 1); assert.equal(pend[0].origen, 'vivo'); assert.equal(pend[0].estado, 'esperando_sd');
    assert.equal(pend[0].ia.estado, 'pendiente');
    assert.equal((await (await s.pedir('/api/vuelos')).json()).length, 0, 'todavía no hay vuelo guardado: espera a la SD');
    assert.equal((await readdir(join(s.dir, 'sesiones'))).length, 0, 'el flujo normal no llena sesiones/');
    const tipos = msgs.filter(m => m[0] === '{').map(m => JSON.parse(m).tipo);
    assert.ok(tipos.includes('vuelo_vivo') && tipos.includes('pendientes') && tipos.includes('fase'), tipos.join());
    // vuelve internet
    s.estado.internet = true; await s.a.internet(true);
    for (let i = 0; i < 50 && !(await (await s.pedir('/api/pendientes')).json())[0].summary; i++) await esperar(20);
    const p2 = (await (await s.pedir('/api/pendientes')).json())[0];
    assert.match(p2.summary, /vuelo en vivo/); assert.equal(p2.ia.estado, 'listo');
    assert.match(s.cliente.llamadas[0].messages[0].content, /acaba de aterrizar/);
    ws.close();
  } finally { await s.cerrar(); }
});

test('SD + vivo = un solo vuelo: al guardar la SD con vivoId se copia el vivo y desaparece el pendiente', async () => {
  const s = await montar({ guion: [{ texto: 'ok' }] });
  try {
    for (const l of lineasSim()) s.serie.enviar(l);
    await esperar(100);
    const [pe] = await (await s.pedir('/api/pendientes')).json();
    const sd = { id: 'sd1', name: 'Ensayo con SD', savedAt: new Date().toISOString(), m: { dist_despegue_m: 17.1 }, params: {}, vivoId: pe.id, summary: 'resumen SD', comparacionVivo: [{ magnitud: 'Altura máx', sd: 94.9, vivo: 95.1 }] };
    const r = await s.pedir('/api/vuelos/sd1', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(sd) });
    assert.equal(r.status, 200);
    const v = await (await s.pedir('/api/vuelos/sd1')).json();
    assert.equal(v.vivo.pendienteId, pe.id); assert.ok(v.vivo.m.altura_max_m > 90); assert.equal(v.comparacionVivo[0].vivo, 95.1);
    assert.equal((await (await s.pedir('/api/pendientes')).json()).length, 0);
    // La IA puede pedir la serie del vivo del vuelo ya juntado
    const s2 = await montar({ guion: [{ herramientas: [{ name: 'get_serie_vivo', input: { id: 'sd1', variables: ['altura_m', 'rssi_dbm'] } }] }, { texto: 'fin' }] });
    await s2.cerrar();
    const { crearEjecutor } = await import('../lib/herramientas.mjs');
    const ej = crearEjecutor({ almacen: s.a.almacen, pendientes: s.a.pendientes });
    const serie = await ej('get_serie_vivo', { id: 'sd1', variables: ['altura_m', 'rssi_dbm'] });
    assert.ok(serie.filas > 100 && serie.filas <= 400, JSON.stringify(serie).slice(0, 200));
    // Un vivoId que ya no está pendiente da error
    const r2 = await s.pedir('/api/vuelos/sd2', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...sd, id: 'sd2' }) });
    assert.equal(r2.status, 404);
  } finally { await s.cerrar(); }
});

test('pendiente: guardar «sin SD» o descartar (con PIN desde otro dispositivo)', async () => {
  const s = await montar({ env: { PIN_IA: '11' } });
  try {
    for (const l of lineasSim()) s.serie.enviar(l);
    await esperar(100);
    let [pe] = await (await s.pedir('/api/pendientes')).json();
    assert.equal((await s.pedir(`/api/pendientes/${pe.id}/sin_sd`, { method: 'POST', headers: { 'x-ip-prueba': '192.168.43.5' } })).status, 401);
    assert.equal((await s.pedir(`/api/pendientes/${pe.id}/sin_sd`, { method: 'POST' })).status, 200);
    const v = await (await s.pedir('/api/vuelos/' + pe.id)).json();
    assert.equal(v.sinSD, true); assert.equal(v.origen, 'vivo');
    // otro vuelo, descartado
    s.a.detector.reiniciar();
    for (const l of lineasSim().map(l => l.replace(/^\$TLM,(\d+),(\d+)/, (m, a, b) => `$TLM,${a},${+b + 400000}`))) s.serie.enviar(l);
    await esperar(100);
    [pe] = await (await s.pedir('/api/pendientes')).json();
    assert.equal((await s.pedir('/api/pendientes/' + pe.id, { method: 'DELETE' })).status, 200);
    assert.equal((await (await s.pedir('/api/pendientes')).json()).length, 0);
  } finally { await s.cerrar(); }
});

test('resumen de la SD emparejada: la IA recibe la orden de comparar SD frente a vivo', async () => {
  const s = await montar({ guion: [{ texto: '**SD frente a vivo** coinciden.' }] });
  try {
    const ev = await leerSSE(await s.pedir('/api/ia/resumen', json({ contexto: contexto(), marca: 20, vivoId: 'vivo20261124_100000' })));
    assert.equal(ev.at(-1).ev, 'fin');
    assert.match(s.cliente.llamadas[0].messages[0].content, /SD frente a vivo/);
    assert.match(s.cliente.llamadas[0].messages[0].content, /vivo20261124_100000/);
  } finally { await s.cerrar(); }
});

test('simulación para todos: solo el portátil, la ven todos, marcada, y deja un pendiente «simulado»', async () => {
  const s = await montar();
  try {
    assert.equal((await s.pedir('/api/admin/simular', json({ velocidad: 5 }, { 'x-ip-prueba': '192.168.43.9' }))).status, 403);
    assert.equal((await s.pedir('/api/admin/simular', json({ velocidad: 99 }))).status, 400);
    const ws = new WebSocket(s.base.replace('http', 'ws') + '/ws'); const msgs = []; ws.onmessage = e => msgs.push(String(e.data)); await new Promise(r => { ws.onopen = r; });
    await s.pedir('/api/admin/grabacion', json({ activa: true }));
    s.a.empezarSimulacion(50);
    assert.equal((await (await s.pedir('/api/estado')).json()).simulacion.activa, true);
    // con la simulación en marcha, lo que llegue del USB se ignora
    s.serie.enviar('$TLM,1,1,500,0,0,0,0,0,0,0,0,1,0,0,4,3,9,-50,9');
    for (let i = 0; i < 120 && s.a.simulacion().activa; i++) await esperar(50);
    await esperar(100);
    assert.ok(!msgs.includes('$TLM,1,1,500,0,0,0,0,0,0,0,0,1,0,0,4,3,9,-50,9'));
    assert.ok(msgs.filter(m => m.startsWith('$TLM')).length > 300, 'el navegador recibe la simulación');
    const sims = msgs.filter(m => m[0] === '{').map(m => JSON.parse(m)).filter(m => m.tipo === 'simulacion');
    assert.deepEqual(sims.map(m => m.activa), [true, false]);
    const [pe] = await (await s.pedir('/api/pendientes')).json();
    assert.equal(pe.simulado, true); assert.match(pe.name, /Simulación/);
    const ses = await readdir(join(s.dir, 'sesiones'));
    assert.equal(ses.length, 1); assert.match(ses[0], /_sim\.tlm$/, 'la grabación manual de una simulación va marcada');
    ws.close();
  } finally { await s.cerrar(); }
});

test('no se puede simular si están llegando datos reales', async () => {
  const s = await montar();
  try {
    s.serie.enviar('$TLM,1,1000,0,0,0,0,36.5,-6.2,0,0,0,1,0,0,4,3,9,-50,9');
    const r = await s.pedir('/api/admin/simular', json({ velocidad: 1 }));
    assert.equal(r.status, 409); assert.match((await r.json()).error, /datos reales/);
  } finally { await s.cerrar(); }
});

test('la simulación del portátil da el mismo vuelo que el CSV de ejemplo de la web (mismo reloj del avión)', async () => {
  const L = []; const sim = new SimulacionEnVivo({ velocidad: 50, onLinea: l => { if (l.startsWith('$TLM,')) L.push(parsearTLM(l)); } });
  await new Promise(r => { sim.o.onFin = r; sim.empezar(); });
  const { rows } = simulate();
  assert.equal(L[0].t_ms, 0);
  assert.ok(L.at(-1).t_ms >= rows.at(-1).t_ms, 'los relojes se solapan, así se emparejan');
});
