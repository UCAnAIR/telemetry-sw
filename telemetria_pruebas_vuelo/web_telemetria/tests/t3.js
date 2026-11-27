// Prueba funcional con el asistente real (IA, estación y teselas falsas) y DOS navegadores:
// el portátil (administrador) y un móvil de la misma red.
//  - ubicación del portátil compartida, aviones (ficha + foto), «Simular vuelo para todos»,
//  - aterrizaje → «Esperando la SD» con resumen automático del vivo,
//  - CSV de la SD → emparejamiento, tabla SD frente a vivo, resumen automático, guardado conjunto,
//  - mapa con teselas (falsas) y foto propia colocada con dos puntos,
//  - comparación con IA usando los aviones, chat del asistente y conversaciones guardadas,
//  - cola sin internet, IndexedDB sin asistente (migración y sincronización) y PIN.
// NODE_PATH=$(npm root -g) node tests/t3.js
const { chromium } = require('playwright');
const path = require('path');
const { servidor, errores, OUT, HTML, SIN_ASISTENTE, png } = require('./comun');
const shot = n => path.join(OUT, n);
let fallos = 0;
const ok = (cond, txt) => { console.log((cond ? 'OK   ' : 'FALLO') + ' ' + txt); if (!cond) fallos++; };
const esperar = async (pg, fn, arg, ms = 10000) => { try { await pg.waitForFunction(fn, arg, { timeout: ms }); return true; } catch { return false; } };
const api = async (S, ruta) => (await fetch(S.url + ruta)).json();
const finIA = sel => esperar.bind(null);

(async () => {
  const S = await servidor(8792), SP = await servidor(8793, '1234');
  const b = await chromium.launch();
  const errs = [];
  try {
    // ================= 1. Portátil y móvil =================
    const c1 = await b.newContext({ viewport: { width: 1400, height: 900 }, geolocation: { latitude: 36.52975, longitude: -6.21565 }, permissions: ['geolocation'] });
    const pg = await c1.newPage(); errores(pg, 'portátil', errs);
    const c2 = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, extraHTTPHeaders: { 'x-ip-prueba': '192.168.43.77' } });
    const mv = await c2.newPage(); errores(mv, 'móvil', errs);
    await pg.goto(S.url); await mv.goto(S.url); await pg.waitForTimeout(1500);
    ok(!(await pg.isHidden('#adm')) && await mv.isHidden('#adm'), 'la administración solo se ve en el portátil');
    ok(/centrado en la ubicación del portátil/.test(await pg.textContent('#adm-geo')), 'el portátil pide su ubicación: ' + await pg.textContent('#adm-geo'));
    ok(await esperar(mv, () => { const b = window.__ucaair.MAPA.base; return b && Math.abs(b[0] - 36.52975) < 1e-6; }), 'el móvil recibe la ubicación del portátil por WebSocket (para centrar su mapa)');
    // invitar
    await pg.click('#invite'); await pg.waitForTimeout(300);
    ok(await pg.evaluate(() => { const c = document.querySelector('#inv-qr'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 100) n++; return n > 1000; }), 'el diálogo «Invitar» dibuja el QR');
    await pg.keyboard.press('Escape');

    // ================= 2. Aviones =================
    await pg.click('#t-av'); await pg.click('#av-nuevo');
    const f = { nombre: 'Halcón', competicion: 'XtraChallenge', masa_vacio_kg: '2.1', masa_despegue_kg: '3.2', superficie_m2: '0.42', envergadura_m: '1.8', cuerda_m: '0.24', perfil: 'S1223', motor: 'Sunnysky X2212', helice: '11×7', bateria: '3S 2200 mAh' };
    for (const [k, v] of Object.entries(f)) await pg.fill(`#av-f [name=${k}]`, v);
    ok(/alargamiento AR = b²\/S = 7,71.*carga alar W\/S = 74,7/.test(await pg.textContent('#av-calc')), 'la ficha calcula alargamiento y carga alar: ' + await pg.textContent('#av-calc'));
    await pg.setInputFiles('#av-foto', { name: 'halcon.png', mimeType: 'image/png', buffer: png(320, 200, [40, 110, 160]) });
    await pg.click('#av-f button[type=submit]');
    ok(await esperar(pg, () => document.querySelectorAll('#avs .av').length === 1 && !!document.querySelector('#avs .av img')), 'avión guardado en el portátil con su foto');
    await fetch(S.url + '/api/aviones/gaviota', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'gaviota', nombre: 'Gaviota', masa_despegue_kg: 2.6, superficie_m2: 0.5, envergadura_m: 2.2 }) });
    ok(await esperar(mv, () => document.querySelectorAll('#p-av option').length === 3), 'el móvil recibe los aviones al momento (WebSocket)');
    await pg.waitForTimeout(300);
    await pg.screenshot({ path: shot('s_aviones.png'), fullPage: true });
    const halcon = (await api(S, '/api/aviones')).find(a => a.nombre === 'Halcón');
    await pg.click('#t-live'); await pg.selectOption('#adm-av', halcon.id); await pg.waitForTimeout(300);
    ok((await api(S, '/api/estado')).avionActual === halcon.id, 'avión que vuela ahora: ' + halcon.nombre);

    // ================= 3. Simular vuelo para todos =================
    await pg.click('#t-live');
    await pg.evaluate(() => fetch('/api/admin/simular', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ velocidad: 20 }) }));
    await pg.waitForTimeout(3000);
    ok(await pg.isVisible('#simban') && await mv.isVisible('#simban'), 'aviso «SIMULACIÓN» en el portátil y en el móvil');
    ok(+(await mv.textContent('#rec-n')).split(' ')[0] > 50, 'el móvil ve la simulación en vivo: ' + await mv.textContent('#rec-n'));
    await pg.screenshot({ path: shot('s_simulacion.png') });
    await mv.screenshot({ path: shot('s_mob_simulacion.png') });
    await pg.locator('#lc-trk').screenshot({ path: shot('s_mapa_vivo.png') });
    ok(await esperar(mv, () => /terminado/.test(document.querySelector('#toasts').textContent), null, 20000), 'al aterrizar, aviso en el móvil: vuelo terminado');
    ok(await esperar(pg, () => /Resumen listo/.test(document.querySelector('#pends').textContent), null, 10000), 'resumen automático de la IA del vuelo en vivo');
    const [pe] = await api(S, '/api/pendientes');
    ok(pe && pe.simulado && pe.avionId === halcon.id, 'queda un vuelo «Esperando la SD» (simulado, con su avión)');
    ok((await api(S, '/api/vuelos')).length === 0, 'todavía no hay vuelo guardado: espera a la SD');
    ok((await api(S, '/api/sesiones')).length === 0, 'el flujo normal no llena la carpeta de sesiones');
    await mv.click('#t-saved'); await mv.waitForTimeout(300);
    ok(/Esperando la SD/.test(await mv.textContent('#v-saved')) && /Simulación/.test(await mv.textContent('#pends')), 'el móvil ve «Esperando la SD»');
    await pg.click('#t-saved'); await pg.waitForTimeout(300);
    await pg.screenshot({ path: shot('s_esperando_sd.png') });

    // ================= 4. CSV de la SD: emparejar, comparar, resumir y guardar todo junto =================
    await pg.click('#t-post');
    const trozos = [];
    await pg.exposeFunction('__trozo', t => trozos.push(t));
    await pg.evaluate(() => new MutationObserver(() => window.__trozo(document.querySelector('#ai-log').textContent.length)).observe(document.querySelector('#ai-log'), { childList: true, subtree: true, characterData: true }));
    await pg.click('#demo');
    ok(/coincide el reloj del avión/.test(await pg.textContent('#pair-st')), 'propone el vuelo en vivo por el reloj del avión: ' + await pg.textContent('#pair-st'));
    ok(await pg.isVisible('#sdv') && await pg.locator('#sdv tbody tr').count() >= 11, 'tabla «SD frente a vivo»');
    ok(await esperar(pg, () => document.querySelectorAll('#ai-log .ai-a').length === 1 && !document.querySelector('#ai-sum').disabled), 'resumen automático al cargar la SD');
    const log = await pg.innerHTML('#ai-log');
    ok(/<b>SD frente a vivo<\/b>/.test(log), 'el resumen de la SD compara con el vivo (con la tabla)');
    ok((await pg.$$('#ai-log img')).length === 0 && /&lt;img/.test(log), 'md(): el HTML del modelo se muestra como texto (escapado)');
    await pg.selectOption('#p-av', halcon.id);
    ok(await pg.inputValue('#p-m') === '3.2' && await pg.inputValue('#p-s') === '0.42', 'el avión rellena masa y superficie');
    trozos.length = 0;
    await pg.click('#ai-sug button:nth-child(2)');
    ok(await esperar(pg, () => document.querySelectorAll('#ai-log .ai-a').length === 2 && !document.querySelector('#ai-go').disabled), 'pregunta sugerida sobre el vuelo respondida');
    ok(new Set(trozos).size > 5, `la respuesta llega por partes (streaming): ${new Set(trozos).size} actualizaciones`);
    await pg.locator('#ai-fold').screenshot({ path: shot('s_ai.png') });
    await pg.locator('#sdv-fold').screenshot({ path: shot('s_sd_vivo.png') });
    // mapa con teselas (falsas) y foto propia con dos puntos
    await pg.locator('#pc-trk').scrollIntoViewIfNeeded(); await pg.waitForTimeout(800);
    ok(await pg.evaluate(() => [...window.__ucaair.MAPA.tes.values()].filter(t => t.ok).length > 3), 'el mapa de Post-vuelo pinta teselas (por el portátil, solo en memoria)');
    await pg.locator('#pc-trk').screenshot({ path: shot('s_mapa.png') });
    await pg.click('#pc-trk .tk-foto');
    await pg.setInputFiles('#foto-f', { name: 'dron.png', mimeType: 'image/png', buffer: png(400, 300, [70, 120, 60]) });
    ok(await esperar(pg, () => /Foto de 400×300/.test(document.querySelector('#foto-st').textContent)), 'foto propia cargada (solo en el navegador)');
    const cv = await pg.locator('#foto-cv').boundingBox();
    await pg.mouse.click(cv.x + cv.width * .3, cv.y + cv.height * .3); await pg.mouse.click(cv.x + cv.width * .7, cv.y + cv.height * .6);
    await pg.fill('#p1-lat', '36.5300'); await pg.fill('#p1-lon', '-6.2160'); await pg.fill('#p2-lat', '36.5290'); await pg.fill('#p2-lon', '-6.2140');
    await pg.click('#foto-2p');
    ok(/Colocada: .* m por píxel, giro/.test(await pg.textContent('#foto-st')), 'georreferencia con dos puntos: ' + await pg.textContent('#foto-st'));
    await pg.fill('#foto-dist', '100'); await pg.click('#foto-esc');
    ok(/Escala: /.test(await pg.textContent('#foto-st')), 'escala con un segmento');
    await pg.locator('#dlg-foto').screenshot({ path: shot('s_foto_dialogo.png') });
    await pg.click('#dlg-foto form button');
    await pg.selectOption('#pc-trk .tk-bg', 'foto'); await pg.waitForTimeout(300);
    await pg.locator('#pc-trk').screenshot({ path: shot('s_mapa_foto.png') });
    await pg.selectOption('#pc-trk .tk-bg', 'sat');
    // guardar todo junto
    await pg.fill('#sv-n', 'Ensayo A'); await pg.fill('#sv-notes', 'perfil fino'); await pg.click('#sv-b'); await pg.waitForTimeout(800);
    ok(/junto con su vuelo en vivo/.test(await pg.textContent('#sv-st')), 'guardado: ' + await pg.textContent('#sv-st'));
    const [va] = await api(S, '/api/vuelos');
    ok(va && va.vivo && va.vivo.summary && va.summary && va.tieneCsv && Array.isArray(va.comparacionVivo) && va.avionId === halcon.id, 'un solo vuelo: SD + CSV + vivo + los dos resúmenes + comparación + avión');
    ok((await api(S, '/api/pendientes')).length === 0, 'el pendiente desaparece al juntarse');
    ok(await esperar(mv, () => /SD \+ vivo/.test(document.querySelector('#sv-t').textContent)), 'el móvil ve el vuelo «SD + vivo» sin recargar');
    // segundo vuelo con otro avión
    await pg.selectOption('#p-av', 'gaviota'); await pg.waitForTimeout(1200);
    await pg.fill('#sv-n', 'Ensayo B'); await pg.click('#sv-b'); await pg.waitForTimeout(600);
    ok((await api(S, '/api/vuelos')).length === 2, 'segundo vuelo guardado (otro avión)');

    // ================= 5. Comparar con IA (aviones) =================
    await pg.click('#t-saved'); await pg.waitForTimeout(400);
    const cbs = pg.locator('.sv-c'); await cbs.nth(0).check(); await cbs.nth(1).check();
    await pg.click('#cmp-b');
    ok(/Distancia de despegue/.test(await pg.textContent('#cmp-out')), 'comparación en tabla');
    await pg.click('#cmp-ai');
    ok(await esperar(pg, () => /Halcón 74,7 N\/m²/.test(document.querySelector('#cmp-ai-out').textContent)), 'la comparación con IA usa las fichas de los aviones (carga alar)');
    await pg.locator('tr:has-text("Ensayo A") .sv-v').click(); await pg.waitForTimeout(300);
    ok(/Vuelo en vivo de esta salida/.test(await pg.textContent('#sv-detail')) && /SD frente a vivo/.test(await pg.textContent('#sv-detail')), 'el detalle muestra el vivo y la comparación');
    await pg.screenshot({ path: shot('s_saved.png'), fullPage: true });

    // ================= 6. Chat del asistente (móvil) =================
    await mv.click('#t-chat'); await mv.waitForTimeout(200);
    await mv.click('#ch-sug button:nth-child(1)');
    ok(await esperar(mv, () => /Hay 2 vuelos/.test(document.querySelector('#ch-log').textContent) && !document.querySelector('#ch-go').disabled), 'chat sin vuelo cargado: consulta los vuelos guardados');
    await mv.click('#ch-guardar'); await mv.waitForTimeout(500);
    ok((await api(S, '/api/chats')).length === 1, 'conversación guardada en el portátil');
    await mv.screenshot({ path: shot('s_mob_chat.png') });
    await pg.click('#t-chat'); await pg.waitForTimeout(300);
    ok(await pg.locator('#ch-lista option').count() === 2, 'el portátil ve la conversación guardada');
    await pg.selectOption('#ch-lista', { index: 1 });
    ok(/Hay 2 vuelos/.test(await pg.textContent('#ch-log')), 'se puede abrir la conversación guardada');
    await pg.screenshot({ path: shot('s_chat.png') });

    // ================= 7. Sin internet: cola =================
    S.sinInternet(true); await pg.waitForTimeout(800); await pg.evaluate(() => window.__ucaair.Asis.refresh()); await pg.waitForTimeout(300);
    ok(/Sin internet/.test(await pg.textContent('#ai-chip')), 'indicador: ' + await pg.textContent('#ai-chip'));
    await pg.click('#t-post'); await pg.fill('#sv-n', 'Ensayo C (sin internet)'); await pg.click('#demo');
    ok(await esperar(pg, () => /Resumen pendiente/.test(document.querySelector('#ai-log').textContent)), 'sin internet: el resumen automático queda pendiente (el vuelo se guarda solo)');
    ok(await esperar(mv, () => /Resumen pendiente/.test(document.querySelector('#sv-t').textContent)), 'el móvil ve «Resumen pendiente»');
    S.sinInternet(false);
    ok(await esperar(mv, () => !/Resumen pendiente/.test(document.querySelector('#sv-t').textContent), null, 12000), 'vuelve internet: la cola se procesa sola');
    await pg.click('#t-saved'); await pg.waitForTimeout(300);
    await pg.screenshot({ path: shot('s_saved_cola.png'), fullPage: true });

    // ================= 8. Sin asistente: IndexedDB + migración + sincronizar =================
    const c3 = await b.newContext();
    const p3 = await c3.newPage(); errores(p3, 'archivo sin asistente', errs, SIN_ASISTENTE);
    await p3.addInitScript(() => { if (!localStorage.getItem('ucaair-vuelos-migrado')) localStorage.setItem('ucaair-vuelos', JSON.stringify([{ id: 'viejo1', name: 'Vuelo antiguo', savedAt: '2026-10-01T10:00:00Z', m: { dist_despegue_m: 19.5 }, params: {} }])); });
    await p3.goto(HTML); await p3.waitForTimeout(2200);
    ok(/solo en este navegador/.test(await p3.textContent('#sv-where')), 'sin asistente: guardado en el navegador');
    ok(/Sin asistente/.test(await p3.textContent('#ai-chip')), 'sin asistente: indicador');
    await p3.click('#t-post'); await p3.click('#demo'); await p3.waitForTimeout(1200);
    ok(/Sin portátil: no hay fondo satélite/.test(await p3.textContent('#pc-trk')), 'sin portátil: el mapa avisa y usa la rejilla');
    await p3.fill('#sv-n', 'Ensayo navegador'); await p3.click('#sv-b'); await p3.waitForTimeout(800);
    await p3.click('#t-saved'); await p3.waitForTimeout(300);
    ok(await p3.locator('.sv-c').count() === 2, 'IndexedDB: vuelo nuevo + vuelo migrado de localStorage');
    await p3.click('#menu-b'); await p3.click('#cfg'); await p3.fill('#cfg-url', S.url); await p3.click('#cfg-ok'); await p3.waitForTimeout(1500);
    ok(/IA: Claude/.test(await p3.textContent('#ai-chip')), 'archivo local conectado al asistente (CORS «null»)');
    await p3.click('#t-saved'); await p3.waitForTimeout(500);
    await p3.click('#sv-sync'); await p3.waitForTimeout(1200);
    const tras = await api(S, '/api/vuelos');
    ok(tras.some(v => v.id === 'viejo1') && tras.find(v => v.name === 'Ensayo navegador')?.tieneCsv, `sincronizado: ${tras.length} vuelos en el portátil (CSV incluido)`);

    // ================= 9. PIN desde otro dispositivo =================
    const c4 = await b.newContext({ extraHTTPHeaders: { 'x-ip-prueba': '192.168.43.80' } });
    const p4 = await c4.newPage(); errores(p4, 'PIN', errs);
    await p4.goto(SP.url); await p4.waitForTimeout(1200);
    await p4.click('#t-post'); await p4.click('#demo');
    ok(await esperar(p4, () => document.querySelector('#dlg-pin').open), 'el resumen automático desde otro dispositivo pide el PIN');
    await p4.fill('#pin-in', '1234'); await p4.click('#dlg-pin button[value=ok]');
    ok(await esperar(p4, () => document.querySelectorAll('#ai-log .ai-a').length === 1 && !document.querySelector('#ai-sum').disabled), 'con el PIN, la IA responde');
    await p4.click('#sv-b'); await p4.waitForTimeout(600);
    ok(/Guardado/.test(await p4.textContent('#sv-st')), 'y se guarda sin volver a pedirlo');
  } catch (e) { fallos++; console.log('EXCEPCIÓN', e.message.split('\n')[0]); } finally {
    console.log('ERRORES', JSON.stringify(errs));
    console.log(fallos || errs.length ? `\n${fallos} FALLOS, ${errs.length} errores de consola` : '\nTODO BIEN');
    await b.close(); S.parar(); SP.parar();
    process.exitCode = fallos || errs.length ? 1 : 0;
  }
})();
