// Comparar vuelos EN VIVO (tabla con datos, no «—») y la comparación de la IA en texto; chat con archivos
// adjuntos (CSV, imagen) y con el modelo y el esfuerzo elegidos.   NODE_PATH=$(npm root -g) node tests/t10.js
const { chromium } = require('playwright');
const path = require('path');
const { servidor, OUT, png } = require('./comun');
let fallos = 0; const ok = (c, t) => { console.log((c ? 'OK   ' : 'FALLO') + ' ' + t); if (!c) fallos++; };
const vivo = (id, nombre, m, extra = {}) => ({ id, name: nombre, origen: 'vivo', savedAt: new Date().toISOString(), params: { masa_kg: null, superficie_m2: null }, m, ...extra });
(async () => {
  const S = await servidor(8799, '', '', 'suscripcion');
  const b = await chromium.launch();
  try {
    // dos vuelos en vivo como los del 28/11 (uno de verdad y un «falso despegue»)
    for (const v of [
      vivo('vivo20261128_124450', 'Vuelo en vivo 28/11 12:44', { duracion_vuelo_s: 346.9, altura_max_m: 61.6, v_suelo_max_ms: 18.94, distancia_recorrida_m: 4388, dist_despegue_gps_m: 69.2, t_carrera_s: 8.9, v_despegue_aire_ms: 14.74, ld_max: 7.5, v_ld_max_ms: 14.04, v_perdida_ms: 7.28, viento_ms: 2.32, viento_desde_deg: 279, paquetes_perdidos_pct: 8.6, alfa_medio_deg: null },
        { analisisVivo: { planeos: [{ como: 'automático (v_z < −0,3 m/s ≥ 6 s)', ld: 7.5 }] } }),
      vivo('vivo20261128_125300', 'Vuelo en vivo 28/11 12:53', { duracion_vuelo_s: 44.5, altura_max_m: 6.8, v_suelo_max_ms: 1.79, distancia_recorrida_m: 18, paquetes_perdidos_pct: 9.1 }),
    ]) { const r = await fetch(S.url + '/api/vuelos/' + v.id, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(v) }); ok(r.ok, 'vuelo guardado ' + v.id + ' (' + r.status + ')'); }
    const pg = await b.newPage({ viewport: { width: 1280, height: 1000 } });
    const errs = []; pg.on('pageerror', e => errs.push(e.message));
    await pg.goto(S.url); await pg.waitForFunction(() => document.querySelector('#ai-chip').textContent === 'IA: tu plan Claude', null, { timeout: 15000 });
    await pg.click('#t-saved'); await pg.waitForFunction(() => document.querySelectorAll('#sv-t .sv-c').length >= 2, null, { timeout: 10000 });
    ok(/69,2/.test(await pg.textContent('#sv-t')), 'la lista enseña el despegue (GPS) del vuelo en vivo');
    for (const c of await pg.$$('#sv-t .sv-c')) await c.check();
    await pg.click('#cmp-b'); await pg.waitForTimeout(300);
    const t = await pg.textContent('#cmp-out');
    ok(/Duración del vuelo/.test(t) && /347/.test(t) && /4[45]/.test(t), 'la comparación trae la duración de los dos vuelos');
    ok(/Altura máxima/.test(t) && /61,6/.test(t) && /6,8/.test(t), 'y la altura máxima');
    ok(/Paquetes perdidos/.test(t) && /8,6/.test(t), 'y los paquetes perdidos');
    ok(/\(7,5\)/.test(t), 'el L/D sin datos del motor sale entre paréntesis');
    ok(!/α crítico/.test(t) && !/C_L en el despegue/.test(t), 'no salen filas vacías (α crítico, C_L…)');
    ok(/En vivo \(radio\)/.test(t), 'dice que son vuelos en vivo');
    await pg.$eval('#cmp-out', e => e.scrollIntoView()); await pg.screenshot({ path: path.join(OUT, 't10_comparacion.png'), fullPage: false });
    // si la IA devolviera un JSON de avisos, se lee como lista (y sin los avisos de sensores no instalados)
    const h = await pg.evaluate(() => textoIA('[{"clave":"general","nivel":"error","motivo":"No parece un vuelo: 44,5 s a 1,79 m/s.","sugerencia":"Marcarlo como prueba en tierra."},{"clave":"general","nivel":"error","motivo":"La caja no detectó IMU, barómetro, brújula, INA219 ni microSD.","sugerencia":"Revisar."}]'));
    ok(/<b>Error:<\/b> No parece un vuelo/.test(h) && !/\[\{/.test(h) && !/no detectó IMU/.test(h), 'un JSON de avisos se ve como lista legible y sin los sensores no instalados');
    // chat con adjuntos, modelo y esfuerzo
    await pg.click('#t-chat'); await pg.waitForTimeout(300);
    await pg.selectOption('#v-chat [data-iaopc] select[data-k="modelo"]', 'opus');
    await pg.selectOption('#v-chat [data-iaopc] select[data-k="esfuerzo"]', 'high');
    ok(await pg.evaluate(() => JSON.stringify(prefIA())) === '{"modelo":"opus","esfuerzo":"high"}', 'el modelo y el esfuerzo se recuerdan');
    ok(await pg.$eval('#v-post [data-iaopc] select[data-k="modelo"]', e => e.value) === 'opus', 'y el chat de Post-vuelo enseña lo mismo');
    await pg.setInputFiles('#ch-file', [{ name: 'datos vuelo.csv', mimeType: 'text/csv', buffer: Buffer.from('t;alt\n0;0\n1;5\n') }, { name: 'ala.png', mimeType: 'image/png', buffer: png(64, 48, [30, 90, 160]) }, { name: 'virus.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') }]);
    await pg.waitForFunction(() => document.querySelectorAll('#ch-adj .adj-c').length === 2, null, { timeout: 5000 }).catch(() => {});
    ok(await pg.$$eval('#ch-adj .adj-c', l => l.length) === 2, 'salen los 2 archivos admitidos (el .exe no)');
    ok(/no se admite/.test(await pg.textContent('#toasts')), 'avisa de que el .exe no se admite');
    // espiar lo que se manda al servidor
    await pg.evaluate(() => { window.__envios = []; const f = window.fetch; window.fetch = (u, o) => { if (String(u).includes('/api/ia/chat')) window.__envios.push(JSON.parse(o.body)); return f(u, o); }; });
    await pg.fill('#ch-q', '¿Qué ves en los archivos?'); await pg.click('#ch-go');
    await pg.waitForFunction(() => !document.querySelector('#ch-go').disabled && document.querySelectorAll('#ch-log .ai-a').length >= 1 && !/escribiendo|•••/.test(document.querySelector('#ch-log').textContent), null, { timeout: 20000 }).catch(() => {});
    await pg.waitForTimeout(500);
    const env = await pg.evaluate(() => window.__envios[0]);
    ok(env && env.modelo === 'opus' && env.esfuerzo === 'high', 'la petición lleva modelo y esfuerzo');
    ok(env && env.adjuntos.length === 2 && env.adjuntos.every(a => a.datos && a.nombre), 'y los 2 archivos en base64');
    ok(env && /Archivos adjuntos con este mensaje: datos vuelo\.csv, ala\.png/.test(env.mensajes.at(-1).content), 'la pregunta dice qué archivos lleva');
    ok(await pg.$$eval('#ch-log .ai-u .adj-c', l => l.length) === 2, 'los archivos se ven en la burbuja de la pregunta');
    ok(await pg.$$eval('#ch-adj .adj-c', l => l.length) === 0, 'y ya no están pendientes');
    const meta = await pg.textContent('#ch-log');
    ok(/Claude, opus · esfuerzo alto/.test(meta), 'la respuesta dice el modelo y el esfuerzo: ' + (meta.match(/Claude,[^\n]{0,40}/) || [''])[0]);
    await pg.screenshot({ path: path.join(OUT, 't10_chat_adjuntos.png') });
    ok(errs.length === 0, 'sin errores de JS: ' + JSON.stringify(errs));
  } finally { await b.close(); S.parar(); }
  console.log(fallos ? `FALLOS: ${fallos}` : 'TODO BIEN'); process.exit(fallos ? 1 : 0);
})();
