// Meteorología del momento del vuelo con Open-Meteo (sin clave). La pide el portátil, solo con internet.
// Se guarda en memoria y en el vuelo; nunca en otro sitio. Es un MODELO meteorológico (no una medida en el campo).
// Datos: Open-Meteo.com (CC BY 4.0), uso no comercial.

const VARS = ['temperature_2m', 'relative_humidity_2m', 'surface_pressure', 'pressure_msl', 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m'];

/**
 * @param {{hacerFetch?: typeof fetch, base?: string}} [o]
 */
export function crearMeteo(o = {}) {
  const hacerFetch = o.hacerFetch || fetch;
  const base = o.base || 'https://api.open-meteo.com/v1/forecast';
  const cache = new Map();
  return {
    /**
     * Tiempo en (lat, lon) a la hora más cercana a «cuando». null si no se puede (sin internet, fuera de rango…).
     * @param {number} lat @param {number} lon @param {string|Date} [cuando]
     */
    async obtener(lat, lon, cuando = new Date()) {
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
      const t = new Date(cuando); if (Number.isNaN(+t)) return null;
      const dia = t.toISOString().slice(0, 10), hora = t.toISOString().slice(0, 13);
      const clave = `${lat.toFixed(2)},${lon.toFixed(2)},${hora}`;
      if (cache.has(clave)) return cache.get(clave);
      const url = `${base}?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&hourly=${VARS.join(',')}&wind_speed_unit=ms&timezone=UTC&start_date=${dia}&end_date=${dia}`;
      let j;
      try { const r = await hacerFetch(url, { signal: AbortSignal.timeout(6000) }); if (!r.ok) return null; j = await r.json(); }
      catch { return null; }
      const h = j?.hourly; if (!h || !Array.isArray(h.time) || !h.time.length) return null;
      // la hora más cercana
      let i = 0, mejor = Infinity;
      h.time.forEach((x, k) => { const d = Math.abs(Date.parse(x + 'Z') - +t); if (d < mejor) { mejor = d; i = k; } });
      const num = v => (Number.isFinite(v) ? v : null);
      const r = {
        fuente: 'Open-Meteo (modelo meteorológico, no medida en el campo)', hora_utc: h.time[i] + 'Z', lat: +lat.toFixed(4), lon: +lon.toFixed(4),
        temperatura_C: num(h.temperature_2m?.[i]), humedad_pct: num(h.relative_humidity_2m?.[i]),
        presion_superficie_Pa: Number.isFinite(h.surface_pressure?.[i]) ? h.surface_pressure[i] * 100 : null,
        presion_mar_Pa: Number.isFinite(h.pressure_msl?.[i]) ? h.pressure_msl[i] * 100 : null,
        viento_ms: num(h.wind_speed_10m?.[i]), viento_desde_deg: num(h.wind_direction_10m?.[i]), rachas_ms: num(h.wind_gusts_10m?.[i]),
        nota: 'Viento a 10 m de altura sobre el terreno, media horaria del modelo.',
      };
      if (r.temperatura_C == null && r.viento_ms == null) return null;
      cache.set(clave, r); if (cache.size > 200) cache.delete(cache.keys().next().value);
      return r;
    },
  };
}
