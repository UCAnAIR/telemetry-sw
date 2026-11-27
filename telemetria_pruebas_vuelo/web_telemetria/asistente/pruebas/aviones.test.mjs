import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montar, json, leerSSE, vuelo } from './ayudas.mjs';
import { validarAvion, tipoImagen } from '../lib/fichas.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const avion = (id, extra = {}) => ({ id, nombre: 'Avión ' + id, competicion: 'XtraChallenge', masa_vacio_kg: 2.1, masa_despegue_kg: 3.2, superficie_m2: 0.42, envergadura_m: 1.8, cuerda_m: 0.24, perfil: 'S1223', ...extra });

test('aviones: validación y cálculos (alargamiento, carga alar)', () => {
  const a = validarAvion(avion('a1'));
  assert.equal(a.alargamiento, 7.71); assert.equal(a.carga_alar_Nm2, 74.7); assert.equal(a.cuerda_media_m, 0.233);
  assert.throws(() => validarAvion(avion('a1', { nombre: ' ' })), /nombre/);
  assert.throws(() => validarAvion(avion('a1', { masa_despegue_kg: 900 })), /masa al despegue/);
  assert.throws(() => validarAvion(avion('a1', { masa_vacio_kg: 4 })), /vacío/);
  assert.throws(() => validarAvion(avion('../x')), /id/);
  assert.throws(() => validarAvion(avion('a1', { superficie_m2: 'mucha' })), /superficie/);
  assert.equal(validarAvion(avion('a1', { alargamiento: 99 })).alargamiento, 7.71, 'lo calculado no se fía del navegador');
  assert.equal(tipoImagen(PNG), 'image/png'); assert.equal(tipoImagen(Buffer.from('<svg>')), null);
});

test('aviones: CRUD, foto (solo imágenes de verdad) y PIN', async () => {
  const s = await montar({ env: { PIN_IA: '7' } });
  const put = (id, a, cab = {}) => s.pedir('/api/aviones/' + id, { method: 'PUT', headers: { 'content-type': 'application/json', ...cab }, body: JSON.stringify(a) });
  try {
    assert.equal((await put('a1', avion('a1'))).status, 200);
    assert.equal((await put('a1', avion('a2'))).status, 400);
    assert.equal((await put('a3', avion('a3', { envergadura_m: -1 }))).status, 400);
    assert.equal((await put('a4', avion('a4'), { 'x-ip-prueba': '192.168.43.2' })).status, 401, 'escribir desde otro dispositivo pide PIN');
    assert.equal((await put('a4', avion('a4'), { 'x-ip-prueba': '192.168.43.2', 'x-ucaair-pin': '7' })).status, 200);
    const L = await (await s.pedir('/api/aviones')).json();
    assert.deepEqual(L.map(a => a.id), ['a1', 'a4']);
    assert.equal((await s.pedir('/api/aviones/a1/foto', { method: 'PUT', body: 'no soy una foto' })).status, 400);
    assert.equal((await s.pedir('/api/aviones/a1/foto', { method: 'PUT', body: PNG })).status, 200);
    const f = await s.pedir('/api/aviones/a1/foto');
    assert.equal(f.headers.get('content-type'), 'image/png'); assert.equal(Buffer.from(await f.arrayBuffer()).length, PNG.length);
    assert.equal((await (await s.pedir('/api/aviones/a1')).json()).imagen, '.png');
    assert.equal((await s.pedir('/api/aviones/a1', { method: 'DELETE' })).status, 200);
    assert.equal((await s.pedir('/api/aviones/a1/foto')).status, 404);
  } finally { await s.cerrar(); }
});

test('guardar un vuelo con avión lo deja como «último usado»; la comparación con IA pide los aviones', async () => {
  const s = await montar({ guion: [{ herramientas: [{ name: 'get_avion', input: { id: 'a1' } }, { name: 'listar_aviones' }] }, { texto: 'Con más carga alar…' }] });
  try {
    await s.pedir('/api/aviones/a1', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(avion('a1')) });
    for (const id of ['v1', 'v2']) await s.pedir('/api/vuelos/' + id, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(vuelo(id, { avionId: 'a1' })) });
    assert.equal((await s.pedir('/api/vuelos/v3', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(vuelo('v3', { avionId: '../a' })) })).status, 400);
    assert.equal((await (await s.pedir('/api/estado')).json()).avionActual, 'a1');
    const ev = await leerSSE(await s.pedir('/api/ia/comparar', json({ ids: ['v1', 'v2'] })));
    assert.equal(ev.at(-1).ev, 'fin');
    const ll = s.cliente.llamadas;
    assert.match(ll[0].messages[0].content, /avión a1/); assert.match(ll[0].messages[0].content, /carga alar/);
    const res = ll[1].messages.at(-1).content;
    assert.match(res[0].content, /"alargamiento":7.71/); assert.match(res[1].content, /Avión a1/);
  } finally { await s.cerrar(); }
});

test('chat siempre disponible: sin vuelo cargado puede consultar vuelos y aviones; se guardan las conversaciones', async () => {
  const s = await montar({ guion: [{ herramientas: [{ name: 'listar_vuelos' }, { name: 'get_resultados' }] }, { texto: 'Tenéis 1 vuelo.' }] });
  try {
    await s.pedir('/api/vuelos/v1', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(vuelo('v1')) });
    const ev = await leerSSE(await s.pedir('/api/ia/chat', json({ mensajes: [{ role: 'user', content: '¿Cuántos vuelos hay?' }] })));
    assert.equal(ev.at(-1).datos.texto, 'Tenéis 1 vuelo.');
    const ll = s.cliente.llamadas;
    assert.match(ll[0].messages[0].content, /no hay ningún vuelo de la SD cargado/);
    assert.match(ll[1].messages.at(-1).content[1].content, /No hay ningún vuelo cargado/);
    // guardar la conversación
    const chat = { id: 'c1', mensajes: [{ role: 'user', content: '¿Cuántos vuelos hay?' }, { role: 'assistant', content: 'Tenéis 1 vuelo.' }] };
    assert.equal((await s.pedir('/api/chats/c1', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(chat) })).status, 200);
    const L = await (await s.pedir('/api/chats')).json();
    assert.equal(L[0].titulo, '¿Cuántos vuelos hay?'); assert.equal(L[0].mensajes.length, 2);
    assert.equal((await s.pedir('/api/chats/c2', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'c2', mensajes: [] }) })).status, 400);
  } finally { await s.cerrar(); }
});
