import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readdir, readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { montar, json, leerSSE, vuelo } from './ayudas.mjs';
import { fechaMadrid } from '../lib/carpetas.mjs';
import { nombreAdjunto, infoAdjunto, infoSTL, medidasImagen } from '../lib/adjuntos.mjs';
import { crearAsistente } from '../lib/app.mjs';
import { crearConfig } from '../lib/config.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type /Catalog /Pages 2 0 R>>endobj\n2 0 obj<</Type /Pages /Count 2>>endobj\n3 0 obj<</Type /Page>>endobj\n4 0 obj<</Type /Page>>endobj\n%%EOF');
const put = (s, ruta, cuerpo, cab = {}) => s.pedir(ruta, { method: 'PUT', headers: { 'content-type': 'application/json', ...cab }, body: typeof cuerpo === 'string' || Buffer.isBuffer(cuerpo) ? cuerpo : JSON.stringify(cuerpo) });
/** Cubo de 10×10×10 en STL binario (12 triángulos). */
function cuboSTL(l = 10) {
  const v = [[0,0,0],[l,0,0],[l,l,0],[0,l,0],[0,0,l],[l,0,l],[l,l,l],[0,l,l]];
  const f = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[2,3,7],[2,7,6],[1,2,6],[1,6,5],[0,4,7],[0,7,3]];
  const b = Buffer.alloc(84 + 50 * f.length); b.writeUInt32LE(f.length, 80);
  f.forEach((t, i) => t.forEach((k, j) => v[k].forEach((c, x) => b.writeFloatLE(c, 84 + i * 50 + 12 + j * 12 + x * 4))));
  return b;
}

test('carpetas: una por día y dentro «vueloN_HHhMM» (hora de Madrid del despegue)', async () => {
  assert.deepEqual(fechaMadrid(new Date('2026-11-24T09:32:00Z')), { dia: '2026-11-24', hora: '1032' });
  assert.deepEqual(fechaMadrid(new Date('2026-07-01T22:15:00Z')), { dia: '2026-07-02', hora: '0015' }, 'verano: UTC+2 y cambio de día');
  const s = await montar();
  try {
    await put(s, '/api/vuelos/a', vuelo('a', { vivo: { inicio: '2026-11-24T09:32:00Z', m: {} } }));
    await put(s, '/api/vuelos/b', vuelo('b', { fechaVuelo: '2026-11-24T11:05:00Z' }));
    await put(s, '/api/vuelos/c', vuelo('c', { fechaVuelo: '2026-11-25T08:00:00Z' }));
    const L = await (await s.pedir('/api/vuelos')).json();
    const c = Object.fromEntries(L.map(v => [v.id, v.carpeta]));
    assert.deepEqual(c, { a: '2026-11-24/vuelo1_10h32', b: '2026-11-24/vuelo2_12h05', c: '2026-11-25/vuelo1_09h00' });
    // al volver a guardar, sigue en la misma carpeta
    await put(s, '/api/vuelos/a', vuelo('a', { vivo: { inicio: '2026-11-24T09:32:00Z', m: {} }, notes: 'otra vez' }));
    assert.equal((await (await s.pedir('/api/vuelos/a')).json()).carpeta, '2026-11-24/vuelo1_10h32');
    // borrar uno no cambia el número de los demás, y el siguiente del día es el 3
    await s.pedir('/api/vuelos/a', { method: 'DELETE' });
    await put(s, '/api/vuelos/d', vuelo('d', { fechaVuelo: '2026-11-24T13:44:00Z' }));
    assert.equal((await (await s.pedir('/api/vuelos/d')).json()).carpeta, '2026-11-24/vuelo3_14h44');
    assert.equal((await (await s.pedir('/api/vuelos/b')).json()).carpeta, '2026-11-24/vuelo2_12h05');
  } finally { await s.cerrar(); }
});

test('la carpeta del vuelo tiene todo junto y legible: json, csv, tlm, resúmenes, comparación, contexto e informe', async () => {
  const s = await montar();
  try {
    const v = vuelo('v1', { summary: '**Resumen SD**', vivo: { inicio: '2026-11-24T09:32:00Z', summary: 'Resumen vivo', m: { altura_max_m: 95.1 } }, comparacionVivo: [{ magnitud: 'Altura máxima', unidad: 'm', sd: 94.9, vivo: 95.1, diferencia: 0.2, comentario: 'Coinciden.' }] });
    await put(s, '/api/vuelos/v1', v);
    await put(s, '/api/vuelos/v1/csv', 't_ms,ax\n0,1\n');
    await s.a.almacen.guardarTlm('v1', '$TLM,1,0,0');
    await put(s, '/api/vuelos/v1/contexto', { contexto: { objetivo: 'Probar el perfil fino', helice: '11×7' }, autor: 'Daniel' });
    const d = join(s.dir, 'vuelos', '2026-11-24', 'vuelo1_10h32');
    const f = (await readdir(d)).sort();
    assert.equal(await s.a.almacen.leerTlm('v1'), '$TLM,1,0,0');
    for (const x of ['comparacion_sd_vivo.md', 'contexto.md', 'informe.md', 'resumen_sd.md', 'resumen_vivo.md', 'sd.csv', 'vuelo1_10h32.tlm', 'vuelo.json']) assert.ok(f.includes(x), x + ' en ' + f);
    const inf = await readFile(join(d, 'informe.md'), 'utf8');
    assert.match(inf, /Resumen SD/); assert.match(inf, /Resumen vivo/); assert.match(inf, /Probar el perfil fino/); assert.match(inf, /\| Altura máxima \(m\) \| 94,90 \| 95,10/);
    assert.match(await readFile(join(d, 'contexto.md'), 'utf8'), /- \*\*Hélice:\*\* 11×7/);
  } finally { await s.cerrar(); }
});

test('migración: los vuelos del formato anterior pasan a su carpeta sin perder nada', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ucaair-mig-'));
  await mkdir(join(dir, 'vuelos'), { recursive: true });
  await writeFile(join(dir, 'vuelos', 'viejo1.json'), JSON.stringify(vuelo('viejo1', { savedAt: '2026-10-01T10:00:00Z', summary: 'antiguo' })));
  await writeFile(join(dir, 'vuelos', 'viejo1.csv'), 't_ms,ax\n0,1\n');
  await writeFile(join(dir, 'vuelos', 'vivo%3a1.json'), JSON.stringify(vuelo('vivo:1', { savedAt: '2026-10-01T12:00:00Z', origen: 'vivo' })));
  await writeFile(join(dir, 'vuelos', 'vivo%3a1.tlm'), '$TLM,1,0');
  await writeFile(join(dir, 'web.html'), 'x');
  const a = await crearAsistente({ config: crearConfig({ PUERTO_SERIE: 'no' }), rutas: { web: join(dir, 'web.html'), vuelos: join(dir, 'vuelos'), sesiones: join(dir, 'ses'), datos: join(dir, 'datos') },
    clientesIA: {}, comprobarInternet: async () => false, obtenerFuenteSerie: async () => ({}), intervaloColaMs: 1e9 });
  try {
    assert.equal(a.almacen.migrados, 2);
    const L = await a.almacen.listar();
    assert.deepEqual(L.map(v => v.carpeta).sort(), ['2026-10-01/vuelo1_12h00', '2026-10-01/vuelo2_14h00']);
    assert.equal(await a.almacen.leerCsv('viejo1'), 't_ms,ax\n0,1\n');
    assert.equal(await a.almacen.leerTlm('vivo:1'), '$TLM,1,0');
    assert.deepEqual((await readdir(join(dir, 'vuelos', '_migrados'))).sort(), ['viejo1.csv', 'viejo1.json', 'vivo%3a1.json', 'vivo%3a1.tlm']);
  } finally { await a.cerrar(); }
});

test('adjuntos: nombres peligrosos, tipos, límite de tamaño, PIN y papelera', async () => {
  for (const ok of ['foto ala.jpg', 'Plano_ala (v2).PDF', 'Fuselaje.CATPart', 'ala.step', 'pieza.stl', 'notas.txt', 'Ñandú-1.png']) assert.ok(nombreAdjunto(ok), ok);
  for (const no of ['../x.png', 'a/b.png', 'a\\b.png', '.oculto.png', 'CON.png', 'nul.pdf', 'virus.exe', 'sin_extension', 'x.png.', 'a..b.png', '<b>.png', 'x'.repeat(130) + '.png', '']) assert.equal(nombreAdjunto(no), null, no);
  const s = await montar({ env: { ADJUNTO_MAX_MB: '1', PIN_IA: '5' } });
  try {
    await put(s, '/api/vuelos/v1', vuelo('v1'));
    for (const no of ['..%2F..%2Fx.png', 'a%2Fb.png', 'CON.png', 'virus.exe', '%2e%2e.png']) assert.equal((await put(s, '/api/vuelos/v1/adjuntos/' + no, PNG)).status, 400, no);
    assert.equal((await put(s, '/api/vuelos/v1/adjuntos/grande.png', Buffer.alloc(1.2 * 1048576))).status, 413);
    assert.equal((await put(s, '/api/vuelos/v1/adjuntos/foto.png', PNG, { 'x-ip-prueba': '192.168.43.9' })).status, 401, 'otro dispositivo: PIN');
    const r = await put(s, '/api/vuelos/v1/adjuntos/foto.png', PNG);
    assert.equal(r.status, 200); assert.deepEqual([(await r.json()).ancho, 1], [1, 1]);
    assert.equal((await put(s, '/api/vuelos/v1/adjuntos/plano.pdf', PDF)).status, 200);
    assert.equal((await put(s, '/api/vuelos/nada/adjuntos/foto.png', PNG)).status, 404);
    const L = await (await s.pedir('/api/vuelos/v1/adjuntos')).json();
    assert.deepEqual(L.map(a => a.nombre), ['foto.png', 'plano.pdf']);
    const g = await s.pedir('/api/vuelos/v1/adjuntos/foto.png');
    assert.equal(g.headers.get('content-type'), 'image/png'); assert.equal(g.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(Buffer.from(await g.arrayBuffer()).equals(PNG));
    assert.equal((await s.pedir('/api/vuelos/v1/adjuntos/foto.png', { method: 'DELETE' })).status, 200);
    const pap = await readdir(join(s.dir, 'vuelos', '_papelera', 'adjuntos'));
    assert.match(pap[0], /__foto\.png$/, 'borrar no destruye: va a la papelera');
    const carpeta = (await (await s.pedir('/api/vuelos/v1')).json()).carpeta;
    assert.match(await readFile(join(s.dir, 'vuelos', carpeta, 'contexto.md'), 'utf8'), /plano\.pdf/);
  } finally { await s.cerrar(); }
});

test('lo que se lee de cada adjunto sin programas externos', () => {
  const cubo = infoSTL(cuboSTL(10));
  assert.deepEqual(cubo.caja, { x: 10, y: 10, z: 10 }); assert.equal(cubo.volumen, 1000); assert.equal(cubo.area, 600); assert.equal(cubo.triangulos, 12);
  const asc = 'solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 20 0 0\nvertex 0 5 0\nendloop\nendfacet\nendsolid';
  assert.deepEqual(infoSTL(Buffer.from(asc)).caja, { x: 20, y: 5, z: 0 });
  const step = Buffer.from("ISO-10303-21;\nHEADER;\nFILE_NAME('ala_principal.stp','2026-11-20',('Daniel'),(''),'','CATIA V5','');\nENDSEC;\nDATA;\n#1=PRODUCT('Ala_principal','Ala_principal','',(#2));\n#5=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));\nENDSEC;");
  const i = infoAdjunto('ala.step', step);
  assert.equal(i.unidades, 'mm'); assert.deepEqual(i.piezas, ['Ala_principal']); assert.equal(i.archivo_original, 'ala_principal.stp');
  assert.match(infoAdjunto('Fuselaje.CATPart', Buffer.alloc(100)).nota, /no se puede leer/);
  assert.equal(infoAdjunto('p.pdf', PDF).paginas, 2);
  const jpg = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 4, 0, 0, 0xFF, 0xC0, 0, 11, 8, 0x01, 0xE0, 0x02, 0x80, 3, 0, 0, 0]);
  assert.deepEqual(medidasImagen(jpg), { ancho: 640, alto: 480 });
});

test('contexto: se edita con historial (quién y cuándo) y pasa del pendiente al vuelo con sus adjuntos', async () => {
  const s = await montar();
  try {
    await put(s, '/api/vuelos/v1', vuelo('v1', { fechaVuelo: '2026-11-20T10:00:00Z' }));
    let r = await (await put(s, '/api/vuelos/v1/contexto', { contexto: { objetivo: 'Despegue en 20 m', piloto: 'Javi' }, autor: 'Daniel' })).json();
    assert.deepEqual(r.cambios, ['objetivo', 'piloto']);
    r = await (await put(s, '/api/vuelos/v1/contexto', { contexto: { objetivo: 'Despegue en 20 m', piloto: 'Javi', conclusiones: 'Faltó viento' }, autor: 'Javi' })).json();
    assert.deepEqual(r.contexto.historial.map(h => [h.autor, h.campos]), [['Daniel', ['objetivo', 'piloto']], ['Javi', ['conclusiones']]]);
    // guardar el vuelo otra vez no borra el contexto
    await put(s, '/api/vuelos/v1', vuelo('v1', { notes: 'x', fechaVuelo: '2026-11-20T10:00:00Z' }));
    assert.equal((await (await s.pedir('/api/vuelos/v1')).json()).contexto.conclusiones, 'Faltó viento');
    // pendiente con contexto y adjunto → al guardar la SD, todo en la carpeta del vuelo
    await s.a.pendientes.guardar({ id: 'vivo1', name: 'Vuelo en vivo', origen: 'vivo', inicio: '2026-11-24T10:00:00Z', m: { altura_max_m: 50 }, savedAt: new Date().toISOString() });
    await s.a.pendientes.guardarTlm('vivo1', '$TLM,1,0');
    await put(s, '/api/pendientes/vivo1/contexto', { contexto: { incidencias: 'Ráfaga en la toma' }, autor: 'Daniel' });
    await put(s, '/api/pendientes/vivo1/adjuntos/avion.png', PNG);
    await put(s, '/api/vuelos/sd1', vuelo('sd1', { vivoId: 'vivo1' }));
    const v = await (await s.pedir('/api/vuelos/sd1')).json();
    assert.equal(v.contexto.incidencias, 'Ráfaga en la toma'); assert.deepEqual(v.adjuntos.map(a => a.nombre), ['avion.png']);
    assert.equal(v.carpeta, '2026-11-24/vuelo1_11h00'); assert.equal(v.tieneTlm, true);
    assert.ok(existsSync(join(s.dir, 'vuelos', '2026-11-24', 'vuelo1_11h00', 'vuelo1_11h00.tlm')), 'el .tlm del vivo con el nombre del vuelo');
    assert.equal((await s.pedir('/api/pendientes/vivo1')).status, 404);
  } finally { await s.cerrar(); }
});

test('la IA ve el contexto y los adjuntos: las imágenes y los PDF llegan como bloques del SDK', async () => {
  const s = await montar({ guion: [{ herramientas: [{ name: 'listar_adjuntos', input: { id: 'v1' } }, { name: 'get_adjunto', input: { id: 'v1', nombre: 'foto.png' } }, { name: 'get_adjunto', input: { id: 'v1', nombre: 'plano.pdf' } }, { name: 'get_adjunto', input: { id: 'v1', nombre: 'ala.stl' } }, { name: 'get_vuelo', input: { id: 'v1' } }] }, { texto: 'Según plano.pdf, pág. 1…' }] });
  try {
    await put(s, '/api/vuelos/v1', vuelo('v1'));
    await put(s, '/api/vuelos/v1/contexto', { contexto: { objetivo: 'Medir el planeo' }, autor: 'D' });
    for (const [n, b] of [['foto.png', PNG], ['plano.pdf', PDF], ['ala.stl', cuboSTL(10)]]) await put(s, '/api/vuelos/v1/adjuntos/' + n, b);
    const ev = await leerSSE(await s.pedir('/api/ia/chat', json({ mensajes: [{ role: 'user', content: '¿Qué medidas tiene el ala?' }] })));
    assert.equal(ev.at(-1).ev, 'fin');
    const u = s.cliente.llamadas[1].messages.at(-1).content;
    assert.deepEqual(u.map(b => b.type), ['tool_result', 'tool_result', 'tool_result', 'tool_result', 'tool_result', 'image', 'document']);
    assert.equal(u[5].source.media_type, 'image/png'); assert.equal(u[6].source.media_type, 'application/pdf'); assert.equal(u[6].title, 'plano.pdf');
    assert.match(u[0].content, /"caja":\{"x":10,"y":10,"z":10\}/);
    assert.match(u[3].content, /"volumen":1000/);
    assert.match(u[4].content, /Medir el planeo/);
    assert.match(s.cliente.llamadas[0].system, /Cita de dónde sale cada medida/);
  } finally { await s.cerrar(); }
});

test('una carpeta de vuelo copiada a mano con el programa abierto aparece sin reiniciar', async () => {
  const s = await montar();
  try {
    assert.equal((await (await s.pedir('/api/vuelos')).json()).length, 0);
    const d = join(s.dir, 'vuelos', '2026-11-28_1244_vuelo01'); await mkdir(d, { recursive: true });
    await writeFile(join(d, 'vuelo.json'), JSON.stringify(vuelo('vivo20261128_124450', { name: 'Vuelo en vivo 28/11 12:44' })));
    const L = await (await s.pedir('/api/vuelos')).json();
    assert.deepEqual(L.map(v => v.id), ['vivo20261128_124450']);
    assert.equal((await (await s.pedir('/api/vuelos/vivo20261128_124450')).json()).name, 'Vuelo en vivo 28/11 12:44');
  } finally { await s.cerrar(); }
});

test('migración a carpetas por día: los vuelos con carpeta antigua y las sesiones de «sesiones» pasan solos, sin perder nada', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ucaair-dias-'));
  const vieja = async (n, v, tlm) => { const d = join(dir, 'vuelos', n); await mkdir(join(d, 'adjuntos'), { recursive: true }); await writeFile(join(d, 'vuelo.json'), JSON.stringify(v)); if (tlm) await writeFile(join(d, 'vivo.tlm'), tlm); await writeFile(join(d, 'adjuntos', 'foto.png'), PNG); };
  await vieja('2026-11-28_1253_vuelo01', vuelo('vivo20261128_125300', { origen: 'vivo', inicio: '2026-11-28T11:53:00Z' }), '$TLM,2,0');
  await vieja('2026-11-28_1244_vuelo01', vuelo('vivo20261128_124450', { origen: 'vivo', inicio: '2026-11-28T11:44:50Z' }), '$TLM,1,0');
  await vieja('2026-11-29_1000_vuelo01', vuelo('sd1', { fechaVuelo: '2026-11-29T09:00:00Z' }), null);
  await mkdir(join(dir, 'ses'), { recursive: true });
  await writeFile(join(dir, 'ses', '20261128_1052.tlm'), '# sesión\n$TLM,1,0\n'); await writeFile(join(dir, 'ses', '20261128_1052_2_sim.tlm'), '# sim\n');
  await writeFile(join(dir, 'web.html'), 'x');
  const a = await crearAsistente({ config: crearConfig({ PUERTO_SERIE: 'no' }), rutas: { web: join(dir, 'web.html'), vuelos: join(dir, 'vuelos'), sesiones: join(dir, 'ses'), datos: join(dir, 'datos') },
    clientesIA: {}, comprobarInternet: async () => false, obtenerFuenteSerie: async () => ({}), intervaloColaMs: 1e9 });
  try {
    assert.equal(a.almacen.migradosADias, 3);
    const L = Object.fromEntries((await a.almacen.listar()).map(v => [v.id, v.carpeta]));
    assert.deepEqual(L, { vivo20261128_124450: '2026-11-28/vuelo1_12h44', vivo20261128_125300: '2026-11-28/vuelo2_12h53', sd1: '2026-11-29/vuelo1_10h00' }, 'numerados por la hora dentro de cada día');
    assert.deepEqual((await readdir(join(dir, 'vuelos', '2026-11-28', 'vuelo1_12h44'))).sort(), ['adjuntos', 'contexto.md', 'informe.md', 'vuelo.json', 'vuelo1_12h44.tlm']);
    assert.equal(await a.almacen.leerTlm('vivo20261128_125300'), '$TLM,2,0');
    assert.equal((await a.almacen.listarAdjuntos('vivo20261128_124450')).length, 1, 'los adjuntos se mueven con su vuelo');
    assert.match(await readFile(join(dir, 'vuelos', '2026-11-28', 'vuelo1_12h44', 'informe.md'), 'utf8'), /2026-11-28\/vuelo1_12h44/);
    assert.ok(!existsSync(join(dir, 'vuelos', '2026-11-28_1244_vuelo01')), 'ya no queda la carpeta antigua');
    // sesiones: a la carpeta de su día; la carpeta «sesiones» vacía desaparece
    assert.deepEqual((await readdir(join(dir, 'vuelos', '2026-11-28'))).filter(f => f.startsWith('sesion')).sort(), ['sesion_completa_10h52.tlm', 'sesion_completa_10h52_2_sim.tlm']);
    assert.ok(!existsSync(join(dir, 'ses')));
    assert.deepEqual((await a.grabador.listar()).map(x => x.nombre).sort(), ['2026-11-28_sesion_completa_10h52.tlm', '2026-11-28_sesion_completa_10h52_2_sim.tlm']);
    assert.equal(readFile && a.grabador.ruta('../x.tlm'), null);
  } finally { await a.cerrar?.(); }
  // segundo arranque: no se mueve nada más
  const b = await crearAsistente({ config: crearConfig({ PUERTO_SERIE: 'no' }), rutas: { web: join(dir, 'web.html'), vuelos: join(dir, 'vuelos'), sesiones: join(dir, 'ses'), datos: join(dir, 'datos') },
    clientesIA: {}, comprobarInternet: async () => false, obtenerFuenteSerie: async () => ({}), intervaloColaMs: 1e9 });
  try { assert.equal(b.almacen.migradosADias || 0, 0); assert.equal((await b.almacen.listar()).length, 3); } finally { await b.cerrar?.(); }
});
