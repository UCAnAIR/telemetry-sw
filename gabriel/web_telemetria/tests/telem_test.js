// Capturas finales: claro, oscuro y móvil, con la web servida por el asistente (flujo real de WebSocket y API).
// NODE_PATH=$(npm root -g) node tests/telem_test.js
const { chromium } = require('playwright');
const path = require('path');
const { servidor, errores, OUT } = require('./comun');
const shot = n => path.join(OUT, n);

(async () => {
  const S = await servidor(8791, '', 'usb'); // con la estación falsa enchufada por USB
  const b = await chromium.launch();
  const errs = [];
  try {
    // ---------- escritorio, claro ----------
    const ctx = await b.newContext({ viewport: { width: 1400, height: 900 }, colorScheme: 'light', geolocation: { latitude: 36.5296, longitude: -6.2156 }, permissions: ['geolocation'] });
    const pg = await ctx.newPage(); errores(pg, 'claro', errs);
    await pg.goto(S.url); await pg.waitForTimeout(4500);
    console.log('enlace:', await pg.textContent('#st-txt'), '| IA:', await pg.textContent('#ai-chip'));
    console.log('altura en vivo:', await pg.textContent('#k-alt .v'), '| paquetes:', await pg.textContent('#rec-n'));
    await pg.screenshot({ path: shot('s_live_light.png') });
    await pg.screenshot({ path: shot('s_live_light_full.png'), fullPage: true });
    await pg.click('#t-post'); await pg.click('#demo'); await pg.waitForTimeout(1500);
    await pg.screenshot({ path: shot('s_post_light.png'), fullPage: true });
    await pg.screenshot({ path: shot('s_post_light_top.png') });
    await pg.locator('#pc-trk').scrollIntoViewIfNeeded(); await pg.waitForTimeout(600);
    await pg.locator('#pc-trk').screenshot({ path: shot('s_mapa_claro.png') });
    await pg.click('#t-fmt'); await pg.screenshot({ path: shot('s_fmt.png'), fullPage: true });
    await pg.click('#t-chat'); await pg.screenshot({ path: shot('s_chat_vacio.png') });
    // ---------- oscuro ----------
    await pg.click('#theme'); await pg.waitForTimeout(300);
    await pg.click('#t-post'); await pg.waitForTimeout(300);
    await pg.screenshot({ path: shot('s_post_dark.png') });
    await pg.click('#t-live'); await pg.waitForTimeout(800);
    await pg.screenshot({ path: shot('s_live_dark.png') });
    await pg.locator('#lc-trk').scrollIntoViewIfNeeded(); await pg.waitForTimeout(600);
    await pg.locator('#lc-trk').screenshot({ path: shot('s_mapa_vivo_oscuro.png') });
    await pg.click('#t-av'); await pg.screenshot({ path: shot('s_aviones_oscuro.png') });
    // contraste: nada de blanco puro sobre negro puro en oscuro
    const bg = await pg.evaluate(() => getComputedStyle(document.body).backgroundColor);
    console.log('fondo oscuro:', bg);
    // ---------- móvil ----------
    const m = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const mp = await m.newPage(); errores(mp, 'móvil', errs);
    await mp.goto(S.url); await mp.waitForTimeout(3500);
    await mp.screenshot({ path: shot('s_mob_live.png') });
    await mp.click('#t-post'); await mp.click('#demo'); await mp.waitForTimeout(1500);
    await mp.screenshot({ path: shot('s_mob_post.png') });
    console.log('ancho de página en móvil:', await mp.evaluate(() => document.documentElement.scrollWidth), '(debe ser 390)');
    await mp.locator('#pc-trk').scrollIntoViewIfNeeded(); await mp.waitForTimeout(600);
    await mp.screenshot({ path: shot('s_mob_mapa.png') });
    await mp.click('#t-av'); await mp.waitForTimeout(300);
    await mp.screenshot({ path: shot('s_mob_aviones.png') });
  } finally {
    console.log('ERRORES', JSON.stringify(errs));
    await b.close(); S.parar();
  }
})();
