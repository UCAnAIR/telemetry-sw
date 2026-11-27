import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montar, vuelo } from './ayudas.mjs';
import { idValido } from '../lib/almacen.mjs';
import net from 'node:net';

/** Petición HTTP cruda, sin que el cliente normalice «..». */
const crudo = (port, ruta) => new Promise(r => { const c = net.connect(port, '127.0.0.1', () => c.write(`GET ${ruta} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`)); let d = ''; c.on('data', x => { d += x; }); c.on('end', () => r(+d.split(' ')[1])); });

test('sirve la web en / y el estado en /api/estado', async () => {
  const s = await montar({ html: '<!doctype html><h1>UCA</h1>' });
  try {
    const r = await s.pedir('/');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/html/);
    assert.match(await r.text(), /UCA/);
    const e = await (await s.pedir('/api/estado')).json();
    assert.equal(e.ok, true);
    assert.equal(e.internet, true);
    assert.equal(e.ia, 'claude');
    assert.equal(e.modelo, 'claude-sonnet-5-5');
    assert.equal(e.admin, true);
    assert.equal(typeof e.version, 'string');
    assert.ok(!JSON.stringify(e).includes('clave-falsa'), 'la clave nunca sale al navegador');
  } finally { await s.cerrar(); }
});

test('ia: «ninguna» sin internet (no hay IA sin conexión)', async () => {
  const s = await montar({ internet: false });
  try { assert.equal((await (await s.pedir('/api/estado')).json()).ia, 'ninguna'); } finally { await s.cerrar(); }
});

test('vuelos: crear, listar, leer, CSV y borrar', async () => {
  const s = await montar();
  try {
    const put = (id, v) => s.pedir('/api/vuelos/' + encodeURIComponent(id), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(v) });
    assert.equal((await put('v1', vuelo('v1'))).status, 200);
    assert.equal((await put('v2:b', vuelo('v2:b'))).status, 200, 'ids con «:» valen (y en Windows se guardan codificados)');
    const lista = await (await s.pedir('/api/vuelos')).json();
    assert.deepEqual(lista.map(v => v.id).sort(), ['v1', 'v2:b']);
    assert.equal((await (await s.pedir('/api/vuelos/v1')).json()).name, 'Ensayo v1');
    assert.equal((await put('v1', vuelo('otro'))).status, 400, 'id del cuerpo distinto al de la URL');
    assert.equal((await put('v3', { id: 'v3' })).status, 400, 'sin resultados');
    // CSV
    const csv = 't_ms,ax\n0,1\n10,2\n';
    assert.equal((await s.pedir('/api/vuelos/v1/csv', { method: 'PUT', headers: { 'content-type': 'text/csv' }, body: csv })).status, 200);
    assert.equal(await (await s.pedir('/api/vuelos/v1/csv')).text(), csv);
    assert.equal((await s.pedir('/api/vuelos/nada/csv', { method: 'PUT', body: csv })).status, 404);
    assert.equal((await (await s.pedir('/api/vuelos/v1')).json()).tieneCsv, true);
    // borrar
    assert.equal((await s.pedir('/api/vuelos/v1', { method: 'DELETE' })).status, 200);
    assert.equal((await s.pedir('/api/vuelos/v1')).status, 404);
    assert.equal((await s.pedir('/api/vuelos/v1', { method: 'DELETE' })).status, 404);
  } finally { await s.cerrar(); }
});

test('validación de id: nunca se construyen rutas con texto sin validar', async () => {
  for (const ok of ['v1', 'a.b', 'A_z-9~:@+', 'x'.repeat(64)]) assert.ok(idValido(ok), ok);
  for (const mal of ['', '.', '..', '../x', 'a/b', 'a\\b', 'x'.repeat(65), 'con espacio', 'ñ', '%2e%2e', null, 5]) assert.ok(!idValido(mal), String(mal));
  const s = await montar();
  try {
    for (const ruta of ['/api/vuelos/..', '/api/vuelos/%2e%2e', '/api/vuelos/a%2Fb', '/api/vuelos/' + 'x'.repeat(65), '/api/vuelos/..%5C..%5Cetc']) {
      // «..» y «%2e%2e» los normaliza el propio fetch (llegan como /api/ → 404); el resto, 400.
      const r = await s.pedir(ruta);
      assert.ok([400, 404].includes(r.status), ruta + ' → ' + r.status);
      assert.ok(!(await r.text()).includes('ok'), ruta);
    }
    const port = s.a.servidor.address().port;
    for (const ruta of ['/api/vuelos/..', '/api/vuelos/../../etc/passwd', '/api/vuelos/%2e%2e', '/api/sesiones/..', '/api/vuelos/..%2F..%2Fx/csv'])
      assert.ok([400, 404].includes(await crudo(port, ruta)), 'crudo ' + ruta);
    const r = await s.pedir('/api/vuelos/..', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(vuelo('..')) });
    assert.ok([400, 404].includes(r.status));
    assert.equal((await s.pedir('/api/sesiones/..%2F..%2Fsecreto')).status, 400);
  } finally { await s.cerrar(); }
});

test('límites de tamaño: JSON de 2 MB y CSV de 20 MB', async () => {
  const s = await montar();
  try {
    const grande = vuelo('g', { notes: 'x'.repeat(2.1 * 1024 * 1024) });
    const r = await s.pedir('/api/vuelos/g', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(grande) });
    assert.equal(r.status, 413);
    await s.pedir('/api/vuelos/c', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(vuelo('c')) });
    const csv = await s.pedir('/api/vuelos/c/csv', { method: 'PUT', body: 'x'.repeat(20 * 1024 * 1024 + 10) });
    assert.equal(csv.status, 413);
  } finally { await s.cerrar(); }
});

test('PIN: protege IA y escritura desde otros dispositivos, no la lectura', async () => {
  const s = await montar({ env: { PIN_IA: '4321' } });
  const otro = { 'x-ip-prueba': '192.168.43.50', 'content-type': 'application/json' };
  try {
    assert.equal((await s.pedir('/api/vuelos', { headers: otro })).status, 200, 'ver no pide PIN');
    let r = await s.pedir('/api/vuelos/p1', { method: 'PUT', headers: otro, body: JSON.stringify(vuelo('p1')) });
    assert.equal(r.status, 401);
    assert.equal((await r.json()).codigo, 'pin');
    r = await s.pedir('/api/vuelos/p1', { method: 'PUT', headers: { ...otro, 'x-ucaair-pin': '4321' }, body: JSON.stringify(vuelo('p1')) });
    assert.equal(r.status, 200);
    assert.equal((await s.pedir('/api/ia/chat', { method: 'POST', headers: otro, body: '{}' })).status, 401);
    assert.equal((await s.pedir('/api/pin', { method: 'POST', headers: { ...otro, 'x-ucaair-pin': '0000' } })).status, 401);
    assert.equal((await s.pedir('/api/pin', { method: 'POST', headers: { ...otro, 'x-ucaair-pin': '4321' } })).status, 200);
    // El propio portátil no necesita PIN
    assert.equal((await s.pedir('/api/vuelos/p2', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(vuelo('p2')) })).status, 200);
    const e = await (await s.pedir('/api/estado', { headers: otro })).json();
    assert.equal(e.pin, true); assert.equal(e.admin, false);
  } finally { await s.cerrar(); }
});

test('administración solo desde el portátil', async () => {
  const s = await montar();
  try {
    const otro = { 'x-ip-prueba': '192.168.43.50' };
    for (const [ruta, metodo] of [['/api/admin/puertos', 'GET'], ['/api/admin/consumo', 'GET'], ['/api/admin/serie', 'POST'], ['/api/admin/grabacion', 'POST']])
      assert.equal((await s.pedir(ruta, { method: metodo, headers: otro, body: metodo === 'POST' ? '{}' : undefined })).status, 403, ruta);
    const c = await (await s.pedir('/api/admin/consumo')).json();
    assert.equal(c.peticiones, 0); assert.equal(c.tope, 150);
    const p = await (await s.pedir('/api/admin/puertos')).json();
    assert.equal(p.puertos[0].ruta, 'COM5');
  } finally { await s.cerrar(); }
});

test('invitar: devuelve URL y QR', async () => {
  const s = await montar();
  try {
    const j = await (await s.pedir('/api/invitar')).json();
    assert.match(j.url, /^http:\/\//);
    assert.ok(j.qr.length >= 21 && j.qr.every(f => f.length === j.qr.length && /^[01]+$/.test(f)));
  } finally { await s.cerrar(); }
});
