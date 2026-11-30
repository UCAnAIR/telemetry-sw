import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montar, leerSSE, contexto, json, vuelo, clienteFalso } from './ayudas.mjs';
import { conversar, esPasajero, SISTEMA } from '../lib/ia.mjs';
import { recortarSerie, MAX_PUNTOS, DEFINICIONES } from '../lib/herramientas.mjs';

test('resumen por SSE con bucle de herramientas (get_resultados → get_serie → texto)', async () => {
  const guion = [
    { herramientas: [{ name: 'get_resultados' }, { name: 'get_eventos' }] },
    { herramientas: [{ name: 'get_serie', input: { variables: ['altura_m', 'vz_ms'], t0: 0, t1: 299, paso_s: 0.01 } }] },
    { texto: '**Resumen**\nDespegue en 17,1 m. <script>alert(1)</script>\n- punto uno' },
  ];
  const s = await montar({ guion });
  try {
    const r = await s.pedir('/api/ia/resumen', json({ contexto: contexto(), marca: 20 }));
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/event-stream/);
    const ev = await leerSSE(r);
    assert.equal(ev[0].ev, 'inicio');
    assert.equal(ev[0].datos.ia, 'claude');
    const textos = ev.filter(e => e.ev === 'texto');
    assert.ok(textos.length > 3, 'llegan varios trozos (streaming)');
    assert.deepEqual(ev.filter(e => e.ev === 'herramienta').map(e => e.datos.nombre), ['get_resultados', 'get_eventos', 'get_serie']);
    const fin = ev.at(-1);
    assert.equal(fin.ev, 'fin');
    assert.match(fin.datos.texto, /^\*\*Resumen\*\*/);
    assert.equal(fin.datos.vueltas, 3);
    assert.deepEqual(fin.datos.uso, { input_tokens: 3000, output_tokens: 600 });
    // Lo que recibió el modelo
    const ll = s.cliente.llamadas;
    assert.equal(ll.length, 3);
    assert.equal(ll[0].model, 'claude-sonnet-5-5');
    assert.equal(ll[0].system, SISTEMA);
    assert.equal(ll[0].tools.length, DEFINICIONES.length);
    assert.match(ll[0].messages[0].content, /marca de 20 m/);
    const res = ll[1].messages.at(-1).content;
    assert.equal(res[0].type, 'tool_result');
    assert.equal(res[0].tool_use_id, 'tu_1_0');
    assert.match(res[0].content, /17\.1/);
    const serie = JSON.parse(ll[2].messages.at(-1).content[0].content);
    assert.ok(serie.filas <= MAX_PUNTOS, 'get_serie limitada a 400 puntos');
    // consumo
    const c = await (await s.pedir('/api/admin/consumo')).json();
    assert.equal(c.peticiones, 1); assert.equal(c.entrada, 3000);
    assert.ok(c.costeUSD > 0);
  } finally { await s.cerrar(); }
});

test('el bucle de herramientas se corta a las 8 vueltas (la última sin herramientas)', async () => {
  const cli = clienteFalso([{ texto: 'miro', herramientas: [{ name: 'get_eventos' }] }]);
  const r = await conversar({ cliente: cli, modelo: 'm', mensajes: [{ role: 'user', content: 'hola' }], herramientas: DEFINICIONES, ejecutar: async () => [] });
  assert.equal(cli.llamadas.length, 8);
  assert.equal(r.vueltas, 8);
  assert.deepEqual(cli.llamadas[7].tool_choice, { type: 'none' });
  assert.equal(cli.llamadas[6].tool_choice, undefined);
});

test('errores de herramienta vuelven al modelo como is_error', async () => {
  const cli = clienteFalso([{ herramientas: [{ name: 'get_serie', input: {} }] }, { texto: 'ok' }]);
  await conversar({ cliente: cli, modelo: 'm', mensajes: [{ role: 'user', content: 'x' }], herramientas: DEFINICIONES, ejecutar: async () => { throw new Error('roto'); } });
  const tr = cli.llamadas[1].messages.at(-1).content[0];
  assert.equal(tr.is_error, true); assert.match(tr.content, /roto/);
});

test('chat: conserva el historial y responde por SSE', async () => {
  const s = await montar({ guion: [{ texto: 'Porque faltó viento de cara.' }] });
  try {
    const mensajes = [{ role: 'user', content: 'Resume' }, { role: 'assistant', content: 'Resumen…' }, { role: 'user', content: '¿Por qué no llegamos a 20 m?' }];
    const ev = await leerSSE(await s.pedir('/api/ia/chat', json({ contexto: contexto(), mensajes })));
    assert.equal(ev.at(-1).datos.texto, 'Porque faltó viento de cara.');
    assert.equal(s.cliente.llamadas[0].messages.length, 3);
    assert.equal((await s.pedir('/api/ia/chat', json({ contexto: contexto(), mensajes: [{ role: 'assistant', content: 'x' }] }))).status, 400);
  } finally { await s.cerrar(); }
});

test('comparar usa listar_vuelos/get_vuelo y admite vuelos que solo están en el navegador', async () => {
  const s = await montar({ guion: [{ herramientas: [{ name: 'get_vuelo', input: { id: 'a' } }, { name: 'get_vuelo', input: { id: 'nav1' } }, { name: 'get_vuelo', input: { id: '../x' } }] }, { texto: 'A es mejor.' }] });
  try {
    await s.pedir('/api/vuelos/a', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(vuelo('a', { summary: 'resumen A' })) });
    const ev = await leerSSE(await s.pedir('/api/ia/comparar', json({ ids: ['a', 'nav1'], vuelos: [vuelo('nav1')] })));
    assert.equal(ev.at(-1).ev, 'fin', JSON.stringify(ev.at(-1)));
    const res = s.cliente.llamadas[1].messages.at(-1).content;
    assert.match(res[0].content, /resumen A/);
    assert.match(res[1].content, /Ensayo nav1/);
    assert.match(res[2].content, /no válido/);
    assert.equal((await s.pedir('/api/ia/comparar', json({ ids: ['a'] }))).status, 400);
  } finally { await s.cerrar(); }
});

test('límite por IP: 10 por minuto', async () => {
  const s = await montar({ env: { IA_POR_MINUTO: '3' }, guion: [{ texto: 'x' }] });
  try {
    const cab = { 'x-ip-prueba': '192.168.43.9' };
    const st = [];
    for (let i = 0; i < 4; i++) { const r = await s.pedir('/api/ia/chat', json({ contexto: contexto(), mensajes: [{ role: 'user', content: 'h' }] }, cab)); st.push(r.status); await r.text(); }
    assert.deepEqual(st, [200, 200, 200, 429]);
    const r = await s.pedir('/api/ia/chat', json({ contexto: contexto(), mensajes: [{ role: 'user', content: 'h' }] }, { 'x-ip-prueba': '192.168.43.10' }));
    assert.equal(r.status, 200, 'otra IP sí puede'); await r.text();
  } finally { await s.cerrar(); }
});

test('tope diario', async () => {
  const s = await montar({ env: { IA_TOPE_DIARIO: '1' }, guion: [{ texto: 'x' }] });
  try {
    const a = await s.pedir('/api/ia/chat', json({ contexto: contexto(), mensajes: [{ role: 'user', content: 'h' }] })); await a.text();
    const b = await s.pedir('/api/ia/chat', json({ contexto: contexto(), mensajes: [{ role: 'user', content: 'h' }] }));
    assert.equal(b.status, 429); assert.match((await b.json()).error, /tope diario/);
  } finally { await s.cerrar(); }
});

test('un error de la API llega como evento «error» con frase clara', async () => {
  const s = await montar({ guion: [{ error: Object.assign(new Error('invalid x-api-key'), { status: 401 }) }] });
  try {
    const ev = await leerSSE(await s.pedir('/api/ia/chat', json({ contexto: contexto(), mensajes: [{ role: 'user', content: 'h' }] })));
    assert.equal(ev.at(-1).ev, 'error');
    assert.match(ev.at(-1).datos.mensaje, /clave de API no es válida/);
  } finally { await s.cerrar(); }
});

test('recortarSerie: como mucho 400 filas y dentro del intervalo', () => {
  const c = contexto();
  const r = recortarSerie(c.serie, { variables: ['altura_m'], t0: 10, t1: 20, paso_s: 0 });
  const filas = r.csv.split('\n').slice(1).map(l => +l.split(',')[0]);
  assert.ok(filas[0] >= 10 && filas.at(-1) <= 20);
  assert.equal(r.filas, 51);
  assert.ok(recortarSerie(c.serie, { variables: ['altura_m', 'vz_ms'] }).filas <= MAX_PUNTOS);
  assert.match(recortarSerie(c.serie, { variables: ['nada'] }).error, /variables/);
});

test('reintenta fallos pasajeros (saturación) y no reintenta una clave mala', async () => {
  const sat = Object.assign(new Error('Overloaded'), { status: 529 });
  const cli = clienteFalso([{ error: sat }, { error: sat }, { texto: 'Bien' }]);
  const r = await conversar({ cliente: cli, modelo: 'm', mensajes: [{ role: 'user', content: 'x' }], herramientas: DEFINICIONES, ejecutar: async () => ({}), esperaBaseMs: 1 });
  assert.equal(r.texto, 'Bien');
  assert.equal(cli.llamadas.length, 3);
  const mala = clienteFalso([{ error: Object.assign(new Error('invalid x-api-key'), { status: 401 }) }, { texto: 'no' }]);
  await assert.rejects(conversar({ cliente: mala, modelo: 'm', mensajes: [{ role: 'user', content: 'x' }], herramientas: DEFINICIONES, ejecutar: async () => ({}), esperaBaseMs: 1 }), /api-key/);
  assert.equal(mala.llamadas.length, 1);
  assert.equal(esPasajero({ status: 500 }), true);
  assert.equal(esPasajero(new Error('fetch failed')), true);
  assert.equal(esPasajero({ status: 400, message: 'bad' }), false);
});

test('si Claude sigue fallando, el resumen de un vuelo guardado pasa solo a la cola', async () => {
  const sat = Object.assign(new Error('Overloaded'), { status: 529 });
  const s = await montar({ guion: [{ error: sat }] });
  try {
    await s.pedir('/api/vuelos/v9', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(vuelo('v9')) });
    const ev = await leerSSE(await s.pedir('/api/ia/resumen', json({ contexto: contexto(), marca: 20, vueloId: 'v9' })));
    const err = ev.find(e => e.ev === 'error');
    assert.ok(err && err.datos.enCola, 'debe avisar de que queda en cola');
    assert.ok(s.a.cola().some(t => t.vueloId === 'v9' && t.estado === 'pendiente'));
  } finally { await s.cerrar(); }
});

test('get_adjunto_chat: texto por tramos, imagen como bloque, sin adjuntos un aviso claro', async () => {
  const { crearEjecutor } = await import('../lib/herramientas.mjs');
  const alm = { listar: async () => [], leer: async () => null };
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const ej = crearEjecutor({ contexto: null, almacen: alm, adjuntosChat: new Map([['d.csv', Buffer.from('a;b\n1;2\n3;4\n5;6')], ['f.png', png]]) });
  const t = await ej('get_adjunto_chat', { nombre: 'd.csv', desde_linea: 2, lineas: 2 });
  assert.equal(t.lineas_totales, 4); assert.equal(t.texto, '1;2\n3;4'); assert.match(t.nota, /más líneas/);
  const i = await ej('get_adjunto_chat', { nombre: 'f.png' });
  assert.equal(i.__bloques[0].type, 'image'); assert.equal(i.__bloques[0].source.media_type, 'image/png');
  assert.match((await ej('get_adjunto_chat', { nombre: 'otro.csv' })).error, /Hay: d\.csv, f\.png/);
  const ej2 = crearEjecutor({ contexto: null, almacen: alm });
  assert.match((await ej2('get_adjunto_chat', { nombre: 'd.csv' })).error, /no hay archivos adjuntos/);
});
