import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montar, contexto, json, vuelo, leerSSE } from './ayudas.mjs';

const esperar = ms => new Promise(r => setTimeout(r, ms));

test('sin internet: el resumen queda en cola y se procesa al volver la conexión', async () => {
  const s = await montar({ internet: false, guion: [{ texto: '**Resumen** listo desde la cola.' }] });
  try {
    await s.pedir('/api/vuelos/v1', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(vuelo('v1')) });
    // Un navegador conectado por WebSocket ve el progreso
    const ws = new WebSocket(s.base.replace('http', 'ws') + '/ws');
    const msgs = []; ws.onmessage = e => msgs.push(String(e.data));
    await new Promise(r => { ws.onopen = r; });

    const e0 = await (await s.pedir('/api/estado')).json();
    assert.equal(e0.ia, 'ninguna'); assert.equal(e0.internet, false); assert.equal(e0.clave, true);

    const r = await s.pedir('/api/ia/resumen', json({ vueloId: 'v1', contexto: contexto(), marca: 20 }));
    assert.equal(r.status, 202);
    const j = await r.json();
    assert.equal(j.pendiente, true);
    assert.equal((await (await s.pedir('/api/vuelos/v1')).json()).ia.estado, 'pendiente');
    assert.equal((await (await s.pedir('/api/estado')).json()).cola, 1);
    assert.equal(s.cliente.llamadas.length, 0, 'no se ha llamado a Claude');

    // Resumen sin vuelo guardado: hay que guardarlo antes
    const r2 = await s.pedir('/api/ia/resumen', json({ contexto: contexto() }));
    assert.equal(r2.status, 409); assert.equal((await r2.json()).codigo, 'guardar_primero');
    // El chat no puede ir a la cola
    const r3 = await s.pedir('/api/ia/chat', json({ contexto: contexto(), mensajes: [{ role: 'user', content: 'h' }] }));
    assert.equal(r3.status, 503); assert.equal((await r3.json()).codigo, 'sin_internet');
    // Comparar sí
    await s.pedir('/api/vuelos/v2', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(vuelo('v2')) });
    assert.equal((await s.pedir('/api/ia/comparar', json({ ids: ['v1', 'v2'] }))).status, 202);

    // Vuelve internet
    s.estado.internet = true;
    await s.a.internet(true);
    for (let i = 0; i < 50 && s.a.cola().some(t => t.estado !== 'listo'); i++) await esperar(20);
    assert.ok(s.a.cola().every(t => t.estado === 'listo'), JSON.stringify(s.a.cola()));
    const v = await (await s.pedir('/api/vuelos/v1')).json();
    assert.equal(v.ia.estado, 'listo');
    assert.match(v.summary, /desde la cola/);
    const cola = await (await s.pedir('/api/ia/cola')).json();
    assert.equal(cola.find(t => t.tipo === 'comparar').texto, '**Resumen** listo desde la cola.');
    assert.ok(!('contexto' in cola[0]), 'la cola no expone el contexto');
    await esperar(50);
    const tipos = msgs.filter(m => m.startsWith('{')).map(m => JSON.parse(m).tipo);
    assert.ok(tipos.includes('cola') && tipos.includes('vuelos'), tipos.join());
    ws.close();
  } finally { await s.cerrar(); }
});

test('con internet: el resumen de un vuelo guardado se guarda en el vuelo', async () => {
  const s = await montar({ guion: [{ texto: 'Resumen directo' }] });
  try {
    await s.pedir('/api/vuelos/v9', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(vuelo('v9')) });
    await leerSSE(await s.pedir('/api/ia/resumen', json({ vueloId: 'v9', contexto: contexto() })));
    const v = await (await s.pedir('/api/vuelos/v9')).json();
    assert.equal(v.summary, 'Resumen directo'); assert.equal(v.ia.estado, 'listo');
  } finally { await s.cerrar(); }
});

test('se puede cancelar un trabajo pendiente', async () => {
  const s = await montar({ internet: false });
  try {
    await s.pedir('/api/vuelos/v1', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(vuelo('v1')) });
    const { trabajo } = await (await s.pedir('/api/ia/resumen', json({ vueloId: 'v1', contexto: contexto() }))).json();
    assert.equal((await s.pedir('/api/ia/cola/' + trabajo.id, { method: 'DELETE' })).status, 200);
    assert.equal(s.a.cola().length, 0);
    assert.equal((await (await s.pedir('/api/vuelos/v1')).json()).ia, null);
  } finally { await s.cerrar(); }
});
