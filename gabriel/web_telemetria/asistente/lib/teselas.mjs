// Mapa de fondo (ortofoto). Por petición de Daniel, NADA se guarda en el disco:
// - Lo normal es que cada navegador pida las teselas directamente al servicio
//   (una <img> dibujada en el canvas no necesita CORS) y las tenga solo en memoria.
// - Como alternativa (MAPA_PROXY=si en ajustes.env), el portátil las reenvía.
//   Entonces guarda unas pocas en RAM, que se pierden al cerrar el programa.

/** Fuente por defecto: ortofoto PNOA del IGN (WMTS, GoogleMapsCompatible = Web Mercator, EPSG:3857). Licencia CC BY 4.0. */
export const PNOA = {
  url: 'https://www.ign.es/wmts/pnoa-ma?request=GetTile&service=WMTS&version=1.0.0&layer=OI.OrthoimageCoverage&style=default&tilematrixset=GoogleMapsCompatible&format=image/jpeg&tilematrix={z}&tilerow={y}&tilecol={x}',
  atribucion: 'PNOA cedido por © Instituto Geográfico Nacional',
  zmax: 20,
};
/** Alternativa documentada (si el IGN falla): Esri World Imagery. Respetad sus condiciones de uso. */
export const ESRI = {
  url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  atribucion: 'Imágenes © Esri, Maxar, Earthstar Geographics y la comunidad de usuarios de SIG',
  zmax: 19,
};
/** PNG transparente de 1×1: se devuelve cuando no hay tesela (así el navegador no apunta errores). */
export const VACIA = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

/**
 * Reenvío de teselas con una caché pequeña en RAM (nunca en disco).
 * «descargar(z,x,y)» se inyecta: la real usa fetch con un User-Agent identificativo.
 */
export class ProxyTeselas {
  /**
   * @param {object} o
   * @param {(z:number,x:number,y:number)=>Promise<Buffer|null>} o.descargar
   * @param {number} [o.maxTeselas=300]  teselas en memoria (unos 6 MB)
   * @param {number} [o.zmax=20]
   * @param {number} [o.simultaneas=2]   descargas a la vez (baja, para no saturar el servicio)
   */
  constructor(o) { Object.assign(this, { maxTeselas: 300, zmax: 20, simultaneas: 2 }, o); this.mem = new Map(); this.activas = 0; this.espera = []; }
  valida(z, x, y) { return [z, x, y].every(Number.isInteger) && z >= 0 && z <= this.zmax && x >= 0 && y >= 0 && x < 2 ** z && y < 2 ** z; }
  async _turno() { if (this.activas < this.simultaneas) { this.activas++; return; } await new Promise(r => this.espera.push(r)); this.activas++; }
  _liberar() { this.activas--; const r = this.espera.shift(); if (r) r(); }

  /** @returns {Promise<{datos:Buffer, origen:'memoria'|'red'|'falta'}>} */
  async obtener(z, x, y, { conRed = true } = {}) {
    const k = `${z}/${x}/${y}`;
    const m = this.mem.get(k);
    if (m) { this.mem.delete(k); this.mem.set(k, m); return { datos: m, origen: 'memoria' }; } // la más usada, al final
    if (!conRed) return { datos: VACIA, origen: 'falta' };
    await this._turno();
    try {
      const b = await this.descargar(z, x, y);
      if (!b || !b.length) return { datos: VACIA, origen: 'falta' };
      this.mem.set(k, b);
      while (this.mem.size > this.maxTeselas) this.mem.delete(this.mem.keys().next().value);
      return { datos: b, origen: 'red' };
    } catch { return { datos: VACIA, origen: 'falta' }; }
    finally { this._liberar(); }
  }
  vaciar() { this.mem.clear(); }
}

/**
 * Descargador real: fetch con User-Agent identificativo y tiempo máximo.
 * @param {string} plantilla URL con {z}, {x} e {y}
 */
export function crearDescargador(plantilla, hacerFetch = fetch) {
  return async (z, x, y) => {
    const url = plantilla.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    const r = await hacerFetch(url, { headers: { 'user-agent': 'UCAAir-Telemetria/2 (equipo universitario UCA&Air; uso no comercial)' }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return null;
    if (!/^image\//.test(r.headers.get('content-type') || '')) return null; // algunos servidores devuelven un XML de error con 200
    return Buffer.from(await r.arrayBuffer());
  };
}
