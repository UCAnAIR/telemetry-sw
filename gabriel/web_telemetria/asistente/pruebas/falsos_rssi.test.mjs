import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DetectorVuelo, parsearTLM, vueloDudoso } from '../lib/vivo.mjs';
import { EntradaUSB, empaquetar, rssiDeByte } from '../lib/caja.mjs';

/** Línea $TLM solo GPS (sin barómetro: vz vacío y vz_gps relleno), como la caja del 28/11/2026. */
const gps = (i, alt, gs) => `$TLM,${i},${i * 1112},${alt},,${gs},0,36.646,-6.1586,,,,,,,,3,20,,,,,0.00,0.5,,0.37`;

test('solo GPS: la deriva de altura con el avión quieto no es un despegue', () => {
  const vu = []; const d = new DetectorVuelo({ onAterrizaje: v => vu.push(v) });
  // 3 min quieto: la altura sube 12 m poco a poco y la velocidad baila hasta 2 m/s (como en la caja del 28/11)
  for (let i = 0; i < 160; i++) d.añadir(parsearTLM(gps(i, (i * 0.08).toFixed(1), (i % 7 === 0 ? 2.0 : 0.2).toFixed(2))));
  d.forzar('fin');
  assert.equal(d.fase, 'tierra'); assert.equal(vu.length, 0);
});

test('solo GPS: un vuelo de verdad (velocidad de vuelo sostenida) sí se detecta', () => {
  const vu = []; const d = new DetectorVuelo({ onAterrizaje: v => vu.push(v) });
  let i = 0;
  for (; i < 30; i++) d.añadir(parsearTLM(gps(i, 0, 0.1)));
  for (let k = 0; k < 60; k++, i++) d.añadir(parsearTLM(gps(i, Math.min(40, k * 2), 14)));
  for (let k = 0; k < 20; k++, i++) d.añadir(parsearTLM(gps(i, 0, 0)));
  assert.equal(vu.length, 1);
});

test('vuelo dudoso: el vuelo real del 28/11 pasa; la deriva quieta, no', () => {
  assert.equal(vueloDudoso({ duracion_vuelo_s: 373.6, altura_max_m: 63, v_suelo_max_ms: 18.9 }), null);
  assert.match(vueloDudoso({ duracion_vuelo_s: null, altura_max_m: 8.5, v_suelo_max_ms: 2.07 }), /velocidad máx\. 2\.1/);
  assert.match(vueloDudoso({ duracion_vuelo_s: 6, altura_max_m: 9, v_suelo_max_ms: 9 }), /6 s en el aire/);
});

test('RSSI del LR02 (AT+DRSSI1): se detecta solo y va a su columna; sin él, nada cambia', async () => {
  assert.equal(rssiDeByte(0xC4), -60); assert.equal(rssiDeByte(60), -60);
  const tr = i => Buffer.from(empaquetar({ seq: i, t_ms: 1000 * i, lat: 36.6, lon: -6.1, alt: 10, gs: 5, fix: 3, sats: 9 }));
  const con = [], e = new EntradaUSB(l => con.push(l), { esperaRssiMs: 30 });
  for (let i = 1; i <= 6; i++) e.meter(Buffer.concat([tr(i), Buffer.from([256 - 70 - i])]));
  const sin = [], e2 = new EntradaUSB(l => sin.push(l), { esperaRssiMs: 30 });
  for (let i = 1; i <= 6; i++) e2.meter(tr(i));
  await new Promise(r => setTimeout(r, 80));
  assert.deepEqual(con.map(l => parsearTLM(l).rssi), [null, null, null, -74, -75, -76]);
  assert.equal(sin.length, 6); assert.ok(sin.every(l => parsearTLM(l).rssi == null)); assert.equal(e2.conRssi, false);
  // Si el LR02 deja de mandarlo (se apaga AT+DRSSI), a las 3 tramas sin él se vuelve al modo normal
  for (let i = 7; i <= 10; i++) { e.meter(tr(i)); await new Promise(r => setTimeout(r, 40)); }
  assert.equal(e.conRssi, false); assert.equal(con.length, 10);
});
