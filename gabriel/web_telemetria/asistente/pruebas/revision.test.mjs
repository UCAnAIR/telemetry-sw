import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montar, json, leerSSE, contexto, vuelo } from './ayudas.mjs';
import { leerRevision, CLAVES_SD } from '../lib/ia.mjs';
import { simulate, lineaTLM } from '../lib/simulador.mjs';

const esperar = ms => new Promise(r => setTimeout(r, ms));
const put = (s, ruta, cuerpo, cab = {}) => s.pedir(ruta, { method: 'PUT', headers: { 'content-type': 'application/json', ...cab }, body: JSON.stringify(cuerpo) });
const lineas = () => { const { live } = simulate(); const u = live.at(-1); return live.concat(Array.from({ length: 30 }, (_, k) => ({ ...u, t: u.t + 0.5 * (k + 1), gs: 0, vz: 0, thr: 0 }))).map((p, i) => lineaTLM({ ...p, seq: i + 1, t_ms: Math.round(p.t * 1000) })); };
const REV_OK = '[{"clave":"CL_despegue","nivel":"aviso","motivo":"C_L de 2,1: demasiado para un perfil sin flaps","sugerencia":"Revisa la masa y la superficie"},{"clave":"inventada","nivel":"error","motivo":"x"},{"clave":"general","nivel":"grave","motivo":"y"}]';

test('leerRevision: valida el esquema y descarta lo que no cumple', () => {
  const r = leerRevision('Aquí va:\n' + REV_OK + '\nfin', CLAVES_SD);
  assert.equal(r.valido, true); assert.equal(r.descartados, 2);
  assert.deepEqual(r.items, [{ clave: 'CL_despegue', nivel: 'aviso', motivo: 'C_L de 2,1: demasiado para un perfil sin flaps', sugerencia: 'Revisa la masa y la superficie' }]);
  assert.deepEqual(leerRevision('No puedo hacerlo.', CLAVES_SD), { items: [], valido: false, descartados: 0 });
  assert.deepEqual(leerRevision('[{"clave": roto', CLAVES_SD).valido, false);
  assert.equal(leerRevision('[]', CLAVES_SD).items.length, 0);
});

test('ajustes compartidos del portátil: valores por defecto, cambio con PIN y validación', async () => {
  const s = await montar({ env: { PIN_IA: '9' } });
  try {
    assert.deepEqual(await (await s.pedir('/api/ajustes')).json(), { autoVivo: true, revVivo: true, autoSD: true, revSD: true, umbral: 'todo', eventosModo: 'auto' });
    assert.equal((await put(s, '/api/ajustes', { revVivo: false }, { 'x-ip-prueba': '192.168.43.4' })).status, 401);
    assert.equal((await put(s, '/api/ajustes', { revVivo: 'no' })).status, 400);
    assert.equal((await put(s, '/api/ajustes', { umbral: 'casi' })).status, 400);
    const r = await (await put(s, '/api/ajustes', { revVivo: false, umbral: 'errores' })).json();
    assert.equal(r.revVivo, false); assert.equal(r.umbral, 'errores');
    assert.equal((await (await s.pedir('/api/estado')).json()).ajustes.revVivo, false);
  } finally { await s.cerrar(); }
});

test('revisión de la SD: JSON válido → avisos; inválido → se ignora con aviso; la anterior va al historial', async () => {
  const s = await montar({ guion: [{ herramientas: [{ name: 'get_resultados' }] }, { texto: REV_OK }] });
  try {
    await put(s, '/api/vuelos/v1', vuelo('v1'));
    let r = await (await s.pedir('/api/ia/revision', json({ contexto: contexto(), vueloId: 'v1' }))).json();
    assert.equal(r.items.length, 1); assert.equal(r.items[0].clave, 'CL_despegue'); assert.match(r.aviso, /descartado 2/);
    assert.match(s.cliente.llamadas[0].messages[0].content, /ÚNICAMENTE con un array JSON/);
    assert.equal((await (await s.pedir('/api/vuelos/v1')).json()).revisionIA.items.length, 1);
    // segunda revisión con una respuesta que no es JSON
    s.cliente.llamadas.length = 0;
    const s2guion = s.cliente; s2guion.crear = async (p, onTexto) => ({ content: [{ type: 'text', text: 'Todo bien, creo.' }], stop_reason: 'end_turn', usage: {} });
    r = await (await s.pedir('/api/ia/revision', json({ contexto: contexto(), vueloId: 'v1' }))).json();
    assert.deepEqual(r.items, []); assert.match(r.aviso, /no devolvió una revisión con el formato esperado/);
    const v = await (await s.pedir('/api/vuelos/v1')).json();
    assert.equal(v.historialIA.length, 1); assert.equal(v.historialIA[0].tipo, 'revision'); assert.equal(v.historialIA[0].items[0].clave, 'CL_despegue');
  } finally { await s.cerrar(); }
});

test('sin internet, la revisión de un vuelo guardado va a la cola; sin guardar, pide guardarlo', async () => {
  const s = await montar({ internet: false, guion: [{ texto: '[]' }] });
  try {
    await put(s, '/api/vuelos/v1', vuelo('v1'));
    assert.equal((await s.pedir('/api/ia/revision', json({ contexto: contexto() }))).status, 409);
    const r = await s.pedir('/api/ia/revision', json({ contexto: contexto(), vueloId: 'v1' }));
    assert.equal(r.status, 202);
    s.estado.internet = true; await s.a.internet(true);
    for (let i = 0; i < 50 && !(await (await s.pedir('/api/vuelos/v1')).json()).revisionIA; i++) await esperar(20);
    assert.deepEqual((await (await s.pedir('/api/vuelos/v1')).json()).revisionIA.items, []);
  } finally { await s.cerrar(); }
});

test('al aterrizar: resumen y revisión del vivo (una sola vez), según los ajustes', async () => {
  const s = await montar({ guion: [{ texto: '[{"clave":"paquetes_perdidos_pct","nivel":"aviso","motivo":"2,5 % perdidos","sugerencia":"Antena"}]' }] });
  try {
    for (const l of lineas()) s.serie.enviar(l);
    for (let i = 0; i < 60 && (s.a.cola().length < 2 || s.a.cola().some(t => t.estado !== 'listo')); i++) await esperar(20);
    const tipos = s.a.cola().map(t => t.tipo);
    assert.deepEqual(tipos, ['resumen_vivo', 'revision_vivo']);
    const [pe] = await (await s.pedir('/api/pendientes')).json();
    assert.equal(pe.revisionIA.items[0].clave, 'paquetes_perdidos_pct');
    // con la revisión al aterrizar apagada, solo el resumen
    await put(s, '/api/ajustes', { revVivo: false });
    s.a.detector.reiniciar();
    for (const l of lineas().map(l => l.replace(/^\$TLM,(\d+),(\d+)/, (m, a, b) => `$TLM,${a},${+b + 500000}`))) s.serie.enviar(l);
    await esperar(100);
    assert.deepEqual(s.a.cola().map(t => t.tipo), ['resumen_vivo', 'revision_vivo', 'resumen_vivo']);
  } finally { await s.cerrar(); }
});

test('forzar análisis: de un vuelo esperando la SD (a la cola) y de los datos en vivo (con revisión)', async () => {
  const s = await montar({ guion: [{ texto: 'Resumen forzado' }] });
  try {
    await s.pedir('/api/ajustes', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ autoVivo: false, revVivo: false }) });
    assert.equal((await s.pedir('/api/ia/forzar', json({ objetivo: 'vivo' }))).status, 409, 'sin datos todavía');
    const L = lineas();
    for (const l of L.slice(0, 120)) s.serie.enviar(l);
    assert.equal(s.a.detector.fase, 'aire');
    const ev = await leerSSE(await s.pedir('/api/ia/forzar', json({ objetivo: 'vivo' })));
    assert.deepEqual(ev.map(e => e.ev).filter((e, i, a) => a.indexOf(e) === i), ['inicio', 'texto', 'revision', 'fin']);
    assert.equal(ev[0].datos.enCurso, true);
    assert.match(s.cliente.llamadas[0].messages[0].content, /sigue en el aire/);
    for (const l of L.slice(120)) s.serie.enviar(l);
    await esperar(50);
    const [pe] = await (await s.pedir('/api/pendientes')).json();
    assert.equal(s.a.cola().length, 0, 'con los automáticos apagados no se encola nada al aterrizar');
    const r = await s.pedir('/api/ia/forzar', json({ objetivo: 'pendiente', id: pe.id }));
    assert.equal(r.status, 202);
    for (let i = 0; i < 60 && s.a.cola().some(t => t.estado !== 'listo'); i++) await esperar(20);
    const p2 = (await (await s.pedir('/api/pendientes')).json())[0];
    assert.equal(p2.summary, 'Resumen forzado');
    assert.equal((await s.pedir('/api/ia/forzar', json({ objetivo: 'pendiente', id: '../x' }))).status, 400);
  } finally { await s.cerrar(); }
});

test('la carpeta del vuelo se descarga entera en un ZIP', async () => {
  const s = await montar();
  try {
    await put(s, '/api/vuelos/v1', vuelo('v1', { summary: 'hola', fechaVuelo: '2026-11-20T10:00:00Z' }));
    await s.pedir('/api/vuelos/v1/csv', { method: 'PUT', body: 't_ms,ax\n0,1\n' });
    const r = await s.pedir('/api/vuelos/v1/carpeta.zip');
    assert.equal(r.headers.get('content-type'), 'application/zip'); assert.match(r.headers.get('content-disposition'), /2026-11-20_vuelo1_11h00\.zip/);
    const z = Buffer.from(await r.arrayBuffer());
    const fin = z.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])); assert.ok(fin > 0);
    const n = z.readUInt16LE(fin + 10); let p = z.readUInt32LE(fin + 16); const nombres = [];
    for (let i = 0; i < n; i++) { const l = z.readUInt16LE(p + 28); nombres.push(z.toString('utf8', p + 46, p + 46 + l)); p += 46 + l; }
    assert.deepEqual(nombres.sort(), ['contexto.md', 'informe.md', 'resumen_sd.md', 'sd.csv', 'vuelo.json'].map(f => '2026-11-20_vuelo1_11h00/' + f));
  } finally { await s.cerrar(); }
});

test('marcas de la revisión («revisado» / «ignorar»): se validan, se guardan y no se pierden al volver a guardar', async () => {
  const s = await montar({ guion: [{ texto: '[{"clave":"CL_despegue","nivel":"error","motivo":"C_L de 2,4","sugerencia":"Revisa la masa"}]' }] });
  try {
    await put(s, '/api/vuelos/v1', vuelo('v1'));
    await (await s.pedir('/api/ia/revision', json({ contexto: contexto(), vueloId: 'v1' }))).json();
    assert.equal((await put(s, '/api/vuelos/v1/marcas', { marcas: { 'x:../y:1': { estado: 'revisado' } } })).status, 400);
    assert.equal((await put(s, '/api/vuelos/v1/marcas', { marcas: { 'ia:CL_despegue:abc': { estado: 'borrar' } } })).status, 400);
    assert.equal((await put(s, '/api/vuelos/nada/marcas', { marcas: {} })).status, 404);
    let r = await (await put(s, '/api/vuelos/v1/marcas', { marcas: { 'ia:CL_despegue:abc': { estado: 'revisado', quien: 'Daniel' }, 'reglas:n_max_g:k2': { estado: 'ignorado' } } })).json();
    assert.equal(Object.keys(r.revisionMarcas).length, 2);
    r = await (await put(s, '/api/vuelos/v1/marcas', { marcas: { 'reglas:n_max_g:k2': null } })).json();
    assert.deepEqual(Object.keys(r.revisionMarcas), ['ia:CL_despegue:abc']);
    // la web vuelve a guardar el vuelo sin esos campos: se conservan
    await put(s, '/api/vuelos/v1', { ...vuelo('v1'), name: 'otro nombre' });
    const v = await (await s.pedir('/api/vuelos/v1')).json();
    assert.equal(v.revisionIA.items[0].clave, 'CL_despegue');
    assert.equal(v.revisionMarcas['ia:CL_despegue:abc'].quien, 'Daniel');
  } finally { await s.cerrar(); }
});
