// Post-vuelo: un CSV de la grabación EN VIVO (sin SD, sin IMU ni barómetro) ya no da «Faltan columnas»:
// se reconoce y se analiza con lo que trae.   NODE_PATH=$(npm root -g) node tests/t9.js
const { chromium } = require('playwright');
const path = require('path');
let fallos = 0; const ok = (c, t) => { console.log((c ? 'OK   ' : 'FALLO') + ' ' + t); if (!c) fallos++; };
(async () => {
  const b = await chromium.launch();
  try {
    const p = await b.newPage({ viewport: { width: 1280, height: 1200 } }); const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto('file://' + path.join(__dirname, '..', 'web', 'dist', 'telemetria_ucaair.html')); await p.waitForTimeout(800);
    await p.evaluate(() => showTab('v-post')); await p.waitForTimeout(200);
    await p.setInputFiles('#file', path.join(__dirname, 'datos', 'sesion_vivo_ejemplo.csv')); await p.waitForTimeout(600);
    const t = await p.textContent('#post-msg');
    ok(!/Faltan columnas/.test(t), 'no se queja de columnas que faltan');
    ok(/es una grabación en vivo/.test(t) && /60 paquetes/.test(t), 'lo reconoce como grabación en vivo con 60 paquetes');
    ok(/Análisis con lo recibido por radio/.test(t) && /Altura máxima/.test(t), 'muestra el análisis con lo que trae');
    ok(/no se puede calcular \(necesita: IMU\)/.test(t), 'explica lo que no se puede calcular');
    ok(errs.length === 0, 'sin errores de JS: ' + JSON.stringify(errs));
  } finally { await b.close(); }
  console.log(fallos ? `FALLOS: ${fallos}` : 'TODO BIEN'); process.exit(fallos ? 1 : 0);
})();
