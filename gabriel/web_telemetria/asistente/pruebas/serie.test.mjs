import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { montar, serieFalsa, sesionesEn } from './ayudas.mjs';
import { GestorSerie } from '../lib/serie.mjs';

const esperar = ms => new Promise(r => setTimeout(r, ms));
const TLM = n => `$TLM,${n},${n * 500},12.3,1.40,13.90,75.3,36.5352411,-6.2088120,9.80,-0.60,0.12,1.020,100,15,4.020,3,11,-71,8.2`;

test('las líneas $TLM del USB llegan a todos los navegadores y, con la grabación manual activada, se graban en disco', async () => {
  const s = await montar();
  try {
    await s.pedir('/api/admin/grabacion', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"activa":true}' });
    const abrir = () => new Promise(r => { const w = new WebSocket(s.base.replace('http', 'ws') + '/ws'); const m = []; w.onmessage = e => m.push(String(e.data)); w.onopen = () => r({ w, m }); });
    const A = await abrir(), B = await abrir();
    await esperar(30);
    s.serie.enviar('# arranque de la estación');
    for (let i = 1; i <= 5; i++) s.serie.enviar(TLM(i) + '\r');
    await esperar(80);
    for (const C of [A, B]) {
      assert.equal(JSON.parse(C.m[0]).tipo, 'hola');
      assert.deepEqual(C.m.filter(x => x.startsWith('$TLM')), [1, 2, 3, 4, 5].map(TLM));
    }
    // Quien entra tarde recibe el historial
    const T = await abrir(); await esperar(50);
    assert.equal(T.m.filter(x => x.startsWith('$TLM')).length, 5);
    // Archivo de sesión
    const arch = await sesionesEn(s.dir);
    assert.equal(arch.length, 1); assert.match(arch[0], /^\d{4}-\d{2}-\d{2}\/sesion_completa_\d{2}h\d{2}\.tlm$/, 'en la carpeta del día: ' + arch[0]);
    const lista = await (await s.pedir('/api/sesiones')).json();
    assert.equal(lista[0].archivo, arch[0]); assert.equal(lista[0].nombre, arch[0].replace('/', '_'));
    s.a.grabador.cerrar(); await esperar(30);
    const txt = await (await s.pedir('/api/sesiones/' + lista[0].nombre)).text();
    assert.equal(txt.split('\n').filter(l => l.startsWith('$TLM')).length, 5);
    // Estado del puerto
    const e = await (await s.pedir('/api/estado')).json();
    assert.equal(e.serie.conectado, true); assert.equal(e.serie.puerto, 'COM5'); assert.equal(e.serie.lineas, 5);
    for (const C of [A, B, T]) C.w.close();
  } finally { await s.cerrar(); }
});

test('admin: pausar la grabación y cambiar de puerto', async () => {
  const s = await montar();
  try {
    let r = await s.pedir('/api/admin/grabacion', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"activa":false}' });
    assert.equal((await r.json()).grabacion.activa, false);
    s.serie.enviar(TLM(1)); await esperar(20);
    assert.equal((await sesionesEn(s.dir)).length, 0);
    r = await s.pedir('/api/admin/serie', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"puerto":"/dev/ttyACM1"}' });
    const e = await r.json();
    assert.equal(e.puerto, '/dev/ttyACM1'); assert.equal(e.modo, 'fijo'); assert.equal(e.conectado, true);
    r = await s.pedir('/api/admin/serie', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"puerto":"no"}' });
    assert.equal((await r.json()).conectado, false);
  } finally { await s.cerrar(); }
});

test('modo auto sin puerto de Espressif: elige el que manda $TLM', async () => {
  const f = serieFalsa([{ ruta: 'COM3' }, { ruta: 'COM7' }]);
  const abrirOrig = f.abrir;
  f.abrir = async (ruta, b, onLinea, onCierre) => { const c = await abrirOrig(ruta, b, onLinea, onCierre); if (ruta === 'COM7') setTimeout(() => onLinea(TLM(1)), 10); else setTimeout(() => onLinea('basura'), 10); return c; };
  const estados = [];
  const g = new GestorSerie({ obtenerFuente: async () => f, puerto: 'auto', baudios: 115200, onLinea: () => {}, onEstado: e => estados.push(e), sondeoMs: 100, reintentoMs: 100000 });
  await g.iniciar();
  assert.equal(g.estado.puerto, 'COM7'); assert.equal(g.estado.conectado, true);
  await g.parar();
});

test('sin el paquete serialport: mensaje claro, sin romper', async () => {
  const g = new GestorSerie({ obtenerFuente: async () => { throw new Error('Cannot find package'); }, puerto: 'auto', baudios: 115200, onLinea: () => {}, onEstado: () => {} });
  await g.iniciar();
  assert.match(g.estado.error, /npm install/);
});
