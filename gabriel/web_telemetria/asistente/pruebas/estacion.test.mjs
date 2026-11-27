// Estación de tierra por USB: lectura de la tarjeta SD del avión (protocolo $CMD/$SD con CRC32).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { crc32 } from 'node:zlib';
import { montar, serieFalsa, json } from './ayudas.mjs';
import { leerLineaSD, LectorSD, estacionFalsa, esVuelo, huella } from '../lib/estacion.mjs';
import { simulate } from '../lib/simulador.mjs';

const esperar = ms => new Promise(r => setTimeout(r, ms));
const csvVuelo = n => { const R = simulate().rows.slice(0, n); const H = Object.keys(R[0]); return H.join(',') + '\n' + R.map(r => H.map(k => r[k] ?? '').join(',')).join('\n'); };

test('los bloques que genera el firmware en C (g++) se leen igual aquí', async () => {
  const L = (await readFile(new URL('./datos/sd_bloques_de_c.txt', import.meta.url), 'utf8')).split('\n');
  const a = leerLineaSD(L[0]), b = leerLineaSD(L[1]);
  assert.equal(a.ok, true); assert.equal(a.datos.toString(), 't_ms,ax,ay\n0,0.1,0.2\n10,0.1,0.3\n');
  assert.equal(b.ok, true); assert.equal(b.len, 512); assert.equal(b.datos[1], 10);
  assert.equal(`total ${(crc32(b.datos, crc32(a.datos)) >>> 0).toString(16)}`, L[2]);
  const k = L[1].length - 10, mal = leerLineaSD(L[1].slice(0, k) + (L[1][k] === 'A' ? 'B' : 'A') + L[1].slice(k + 1)); assert.equal(mal.ok, false, 'un carácter cambiado: CRC malo');
  assert.ok(esVuelo('/UCAAIR/VUELO_001.CSV') && esVuelo('VUELO_007.csv') && !esVuelo('/UCAAIR/NOTAS.TXT') && !esVuelo('/OTRA/VUELO_001.CSV'));
});

test('lector: lista, descarga con un bloque estropeado (se pide otra vez) y comprueba el CRC total', async () => {
  const datos = csvVuelo(400);
  const est = estacionFalsa({ archivos: { '/UCAAIR/VUELO_001.CSV': datos, '/UCAAIR/VUELO_002.CSV': 'corto', '/UCAAIR/NOTAS.TXT': 'x' }, estropear: [1, 3] });
  const lector = new LectorSD({ escribir: async l => { await est.orden(l); return true; }, esperaMs: 500 });
  est.escuchar(l => lector.recibir(l));
  const L = await lector.listar();
  assert.deepEqual(L.map(a => a.ruta), ['/UCAAIR/VUELO_001.CSV', '/UCAAIR/VUELO_002.CSV']);
  const pasos = [];
  const d = await lector.descargar('/UCAAIR/VUELO_001.CSV', (h, t) => pasos.push([h, t]));
  assert.equal(d.toString(), datos); assert.ok(pasos.length > 3 && pasos.at(-1)[0] === pasos.at(-1)[1]);
  assert.equal(est.leidos.filter(r => r === '/UCAAIR/VUELO_001.CSV').length, 3, 'ENVIAR + 2 reintentos de bloque');
  await assert.rejects(lector.descargar('/UCAAIR/NOTAS.TXT'), /no válido/);
  await assert.rejects(lector.descargar('../VUELO_001.CSV'), /no válido/);
  est.ponerTarjeta(false); await esperar(5);
  await assert.rejects(lector.listar(), /No hay tarjeta/);
  // sin estación conectada
  await assert.rejects(new LectorSD({ escribir: async () => false }).listar(), /no está conectada/);
  // la estación no contesta
  await assert.rejects(new LectorSD({ escribir: async () => true, esperaMs: 50 }).listar(), /no responde/);
});

test('asistente: al meter la tarjeta en la estación, lista los vuelos nuevos; importar (solo el portátil) y no repetir', async () => {
  const datos = csvVuelo(300);
  const est = estacionFalsa({ archivos: { '/UCAAIR/VUELO_001.CSV': datos, '/UCAAIR/VUELO_002.CSV': csvVuelo(50) }, estropear: [2], tarjeta: false });
  const s = await montar({ serie: serieFalsa(undefined, est) });
  try {
    await esperar(50);
    est.ponerTarjeta(true);
    for (let i = 0; i < 50 && !(await (await s.pedir('/api/sd')).json()).archivos.length; i++) await esperar(20);
    let sd = await (await s.pedir('/api/sd')).json();
    assert.equal(sd.tarjeta, true); assert.equal(sd.archivos.length, 2); assert.ok(sd.archivos.every(a => !a.importado));
    assert.equal((await s.pedir('/api/sd/importar', json({ ruta: '/UCAAIR/VUELO_001.CSV' }, { 'x-ip-prueba': '192.168.43.5' }))).status, 403, 'solo desde el portátil');
    assert.equal((await s.pedir('/api/sd/importar', json({ ruta: '/UCAAIR/OTRO.CSV' }))).status, 404);
    const r = await (await s.pedir('/api/sd/importar', json({ ruta: '/UCAAIR/VUELO_001.CSV' }))).json();
    assert.equal(r.ok, true); assert.equal(r.bytes, Buffer.byteLength(datos));
    assert.equal(await (await s.pedir('/api/sd/archivo/' + r.id)).text(), datos);
    assert.equal((await s.pedir('/api/sd/archivo/..%2F..%2Fx')).status, 400);
    sd = await (await s.pedir('/api/sd/listar', { method: 'POST' })).json();
    assert.deepEqual(sd.archivos.map(a => a.importado), [true, false], 'recuerda lo importado (huella)');
    assert.equal(est.escrituras, 0, 'nunca se escribe en la tarjeta');
    assert.ok(s.a.serie.estado.lineas > 0, 'la telemetría intercalada sigue llegando');
    est.ponerTarjeta(false); await esperar(30);
    assert.deepEqual((await (await s.pedir('/api/sd')).json()).archivos, []);
    assert.ok(huella({ ruta: '/a', bytes: 1, fecha: null }).includes('|1|-'));
  } finally { await s.cerrar(); }
});
