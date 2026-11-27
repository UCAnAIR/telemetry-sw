import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { montar, json } from './ayudas.mjs';
import { ProxyTeselas, VACIA, PNOA } from '../lib/teselas.mjs';

const JPG = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 4]);

test('proxy de teselas: solo en memoria, con límite y pocas descargas a la vez', async () => {
  let llamadas = 0, simultaneas = 0, max = 0;
  const p = new ProxyTeselas({ maxTeselas: 3, simultaneas: 2, descargar: async () => { llamadas++; simultaneas++; max = Math.max(max, simultaneas); await new Promise(r => setTimeout(r, 10)); simultaneas--; return JPG; } });
  await Promise.all([1, 2, 3, 4, 5].map(x => p.obtener(17, x, 1)));
  assert.equal(llamadas, 5); assert.ok(max <= 2, 'como mucho 2 a la vez');
  assert.equal(p.mem.size, 3, 'límite de teselas en RAM');
  assert.equal((await p.obtener(17, 5, 1)).origen, 'memoria');
  assert.equal((await p.obtener(17, 1, 1, { conRed: false })).origen, 'falta');
  assert.equal((await p.obtener(17, 1, 1, { conRed: false })).datos, VACIA);
  assert.ok(!p.valida(21, 0, 0) && !p.valida(3, 8, 0) && p.valida(3, 7, 7));
  assert.match(PNOA.url, /layer=OI\.OrthoimageCoverage.*tilematrixset=GoogleMapsCompatible.*format=image\/jpeg/);
});

test('ruta /api/teselas: reenvía, no escribe nada en disco, y sin internet da una imagen vacía (sin error)', async () => {
  const s = await montar({ env: { MAPA_PROXY: 'si' } });
  try {
    let n = 0; s.a.teselas.descargar = async () => { n++; return JPG; };
    let r = await s.pedir('/api/teselas/17/63280/51070');
    assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/jpeg'); assert.equal(r.headers.get('x-tesela'), 'red');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    r = await s.pedir('/api/teselas/17/63280/51070'); assert.equal(r.headers.get('x-tesela'), 'memoria'); assert.equal(n, 1);
    for (const mal of ['/api/teselas/25/1/1', '/api/teselas/3/9/0', '/api/teselas/a/b/c', '/api/teselas/3/-1/0']) assert.equal((await s.pedir(mal)).status, 400, mal);
    s.estado.internet = false; await s.a.internet(true);
    r = await s.pedir('/api/teselas/17/1/1');
    assert.equal(r.status, 200); assert.equal(r.headers.get('x-tesela'), 'falta'); assert.equal(r.headers.get('content-type'), 'image/png');
    const archivos = (await readdir(s.dir, { recursive: true })).filter(f => /mapa|tesel|\.img$|\.jpg$/.test(f));
    assert.deepEqual(archivos, [], 'nada del mapa en disco');
    const e = await (await s.pedir('/api/estado')).json();
    assert.equal(e.mapa.proxy, true); assert.match(e.mapa.atribucion, /Instituto Geográfico Nacional/);
  } finally { await s.cerrar(); }
});

test('sin MAPA_PROXY, la web pide las teselas directamente al IGN (URL en /api/estado)', async () => {
  const s = await montar();
  try {
    const e = await (await s.pedir('/api/estado')).json();
    assert.equal(e.mapa.proxy, false); assert.match(e.mapa.url, /^https:\/\/www\.ign\.es\/wmts\/pnoa-ma\?/);
  } finally { await s.cerrar(); }
});

test('ubicación del portátil: solo el portátil la manda; se reparte a todos (solo en memoria)', async () => {
  const s = await montar();
  try {
    const ws = new WebSocket(s.base.replace('http', 'ws') + '/ws'); const msgs = []; ws.onmessage = e => msgs.push(String(e.data)); await new Promise(r => { ws.onopen = r; });
    assert.equal((await s.pedir('/api/admin/ubicacion', json({ lat: 36.5, lon: -6.2 }, { 'x-ip-prueba': '192.168.43.3' }))).status, 403);
    assert.equal((await s.pedir('/api/admin/ubicacion', json({ lat: 200, lon: 0 }))).status, 400);
    assert.equal((await s.pedir('/api/admin/ubicacion', json({ lat: 36.53, lon: -6.21, precision: 12.4 }))).status, 200);
    await new Promise(r => setTimeout(r, 50));
    assert.ok(msgs.some(m => m.includes('"tipo":"ubicacion"') && m.includes('36.53')));
    assert.deepEqual((await (await s.pedir('/api/estado')).json()).ubicacion, { lat: 36.53, lon: -6.21, precision: 12 });
    ws.close();
  } finally { await s.cerrar(); }
});
