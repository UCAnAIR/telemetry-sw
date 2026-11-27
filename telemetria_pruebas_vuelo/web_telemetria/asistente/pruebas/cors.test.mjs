import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montar } from './ayudas.mjs';
import { origenPermitido, esIpPrivada } from '../lib/red.mjs';

test('orígenes permitidos', () => {
  for (const o of ['null', 'http://192.168.4.1', 'http://localhost:8787', 'http://localhost:5500', 'http://127.0.0.1:3000', 'http://10.1.2.3:8787', 'http://172.16.0.9', 'http://172.31.255.1:8787', 'http://192.168.43.17:8787', 'http://ucaair.local:8787'])
    assert.ok(origenPermitido(o), o);
  for (const o of [undefined, '', 'https://evil.com', 'http://172.32.0.1', 'http://172.15.0.1', 'http://8.8.8.8', 'http://192.169.1.1', 'file://x', 'http://localhost.evil.com'])
    assert.ok(!origenPermitido(o), String(o));
  assert.ok(esIpPrivada('10.0.0.1') && !esIpPrivada('100.64.0.1'));
});

test('preflight con Private-Network para la web servida por el ESP32 y por archivo', async () => {
  const s = await montar();
  try {
    for (const origen of ['http://192.168.4.1', 'null', 'http://192.168.43.20:8787']) {
      const r = await s.pedir('/api/ia/resumen', { method: 'OPTIONS', headers: { origin: origen, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type,x-ucaair-pin', 'access-control-request-private-network': 'true' } });
      assert.equal(r.status, 204, origen);
      assert.equal(r.headers.get('access-control-allow-origin'), origen);
      assert.equal(r.headers.get('access-control-allow-private-network'), 'true');
      assert.match(r.headers.get('access-control-allow-headers'), /x-ucaair-pin/);
      assert.match(r.headers.get('access-control-allow-methods'), /DELETE/);
    }
    const r = await s.pedir('/api/estado', { headers: { origin: 'http://192.168.4.1' } });
    assert.equal(r.headers.get('access-control-allow-origin'), 'http://192.168.4.1');
  } finally { await s.cerrar(); }
});

test('una web de fuera no recibe CORS ni puede escribir', async () => {
  const s = await montar();
  try {
    const pre = await s.pedir('/api/vuelos/x', { method: 'OPTIONS', headers: { origin: 'https://evil.com', 'access-control-request-method': 'PUT' } });
    assert.equal(pre.status, 403);
    assert.equal(pre.headers.get('access-control-allow-origin'), null);
    const get = await s.pedir('/api/estado', { headers: { origin: 'https://evil.com' } });
    assert.equal(get.headers.get('access-control-allow-origin'), null);
    const del = await s.pedir('/api/vuelos/x', { method: 'DELETE', headers: { origin: 'https://evil.com' } });
    assert.equal(del.status, 403);
  } finally { await s.cerrar(); }
});
