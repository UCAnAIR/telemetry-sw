// UCA&Air · protocolo de la caja del avión (versión 2): UN solo protocolo para cualquier combinación de sensores.
// ---------------------------------------------------------------------------------------------------------------
// Lógica que NO depende del hardware: se compila y se prueba en el PC con g++ (ver «Pruebas» en ../LEEME.md).
// La usan la caja del avión, la tierra con C3 y la estación XIAO; el asistente tiene una copia en JavaScript
// (asistente/lib/lr02.mjs) que se prueba con tramas generadas por este código.
//
// Trama (little-endian):  A7 3C | len | carga (len bytes) | CRC-16/CCITT-FALSE de (len + carga), byte bajo primero
// Carga:  version=2 | tipo (1 = DATOS, 2 = ESTADO) | seq u16 | t_ms u32 | …
//   DATOS:  mascara u16 | los campos cuyo bit está a 1, en el orden de UCAG_CAMPOS (solo viajan los que hay)
//   ESTADO: firmware u16 | vpil_mv u16 | fix u8 | sats u8 | por cada sensor (UCAG_NSENS): estado, edad, errores, dir
#pragma once
#include <stdint.h>
#include <string.h>
#include <stdio.h>
#include <math.h>

#define UCAG_SYNC0      0xA7
#define UCAG_SYNC1      0x3C
#define UCAG_VERSION    2
#define UCAG_FIRMWARE   0x0200      // 2.0
#define UCAG_TIPO_DATOS  1
#define UCAG_TIPO_ESTADO 2
#define UCAG_MAX_CARGA  64
#define UCAG_MAX_TRAMA  (3 + UCAG_MAX_CARGA + 2)

// ---- Campos de DATOS: bit de la máscara, bytes y qué son -------------------------------------------------------
enum UcagCampo {
  UC_POS = 0,     // lat_e7 i32, lon_e7 i32 (8 B)                          GPS
  UC_ALT_GPS,     // alt_dm i16: altura GPS sobre la del arranque (2 B)     GPS
  UC_GS,          // gs_cms u16 (2 B)                                       GPS
  UC_CRS,         // crs_cdeg u16 (2 B) (curso; solo con v > 0,5 m/s)       GPS
  UC_VZ_GPS,      // vz_cms i16 (+ sube) (2 B)                              GPS
  UC_GPS_Q,       // hacc_dm u8, fix u8, sats u8 (3 B)                      GPS
  UC_HDG,         // hdg_ddeg u16: rumbo de proa magnético (2 B)            brújula
  UC_VPIL,        // vpil_mv u16: pilas de la electrónica (2 B)             ADC
  UC_ALT_BARO,    // alt_dm i16: altura barométrica sobre el arranque (2 B) barómetro
  UC_VZ_BARO,     // vz_cms i16 (2 B)                                       barómetro
  UC_ACT,         // pitch_cdeg i16, roll_cdeg i16 (4 B)                    IMU
  UC_ACEL,        // nz_milli i16, ax_cms2 i16 (4 B)                        IMU
  UC_VBAT,        // vbat_mv u16: batería de vuelo (2 B)                    INA219
  UC_IBAT,        // ibat_ca i16, mah u16 (4 B)                             INA219
  UC_RC,          // thr u8 (0–100), ele i8 (−100…100) (2 B)                receptor RC
  UC_NCAMPOS
};
static const uint8_t UCAG_BYTES[UC_NCAMPOS] = {8, 2, 2, 2, 2, 3, 2, 2, 2, 2, 4, 4, 2, 4, 2};

// ---- Sensores (para ESTADO y la salud) ---------------------------------------------------------------------------
enum UcagSensor { US_IMU = 0, US_BARO, US_GPS, US_MAG, US_INA, US_SD, US_PILAS, UCAG_NSENS };
static const char *const UCAG_SENS_NOMBRE[UCAG_NSENS] = {"imu", "baro", "gps", "mag", "ina", "sd", "pilas"};
enum UcagEstado { UE_NO = 0, UE_OK = 1, UE_FALLO = 2, UE_SIN_DATOS = 3 };
static const char *const UCAG_EST_NOMBRE[4] = {"no", "ok", "fallo", "sin"};

// Todos los valores de un paquete de DATOS (solo cuentan los que tienen su bit en «mascara»)
struct UcagDatos {
  uint16_t seq = 0; uint32_t t_ms = 0; uint16_t mascara = 0;
  int32_t lat_e7 = 0, lon_e7 = 0; int16_t alt_gps_dm = 0; uint16_t gs_cms = 0, crs_cdeg = 0; int16_t vz_gps_cms = 0;
  uint8_t hacc_dm = 255, fix = 0, sats = 0; uint16_t hdg_ddeg = 0, vpil_mv = 0;
  int16_t alt_baro_dm = 0, vz_baro_cms = 0, pitch_cdeg = 0, roll_cdeg = 0, nz_milli = 0, ax_cms2 = 0;
  uint16_t vbat_mv = 0; int16_t ibat_ca = 0; uint16_t mah = 0; uint8_t thr = 0; int8_t ele = 0;
  void poner(UcagCampo c) { mascara |= (uint16_t)(1u << c); }
  bool hay(UcagCampo c) const { return mascara & (1u << c); }
};
struct UcagSensorEstado { uint8_t estado = UE_NO, edad_ds = 255, errores = 0, dir = 0; };  // edad en décimas de s (255 = ≥ 25,5 s)
struct UcagEstadoCaja {
  uint16_t seq = 0; uint32_t t_ms = 0; uint16_t firmware = UCAG_FIRMWARE, vpil_mv = 0xFFFF; uint8_t fix = 0, sats = 0;
  UcagSensorEstado s[UCAG_NSENS];
};

// CRC-16/CCITT-FALSE (polinomio 0x1021, inicial 0xFFFF). «123456789» → 0x29B1.
inline uint16_t ucagCrc16(const uint8_t *d, size_t n, uint16_t crc = 0xFFFF) {
  while (n--) { crc ^= (uint16_t)(*d++) << 8; for (int i = 0; i < 8; i++) crc = (crc & 0x8000) ? (uint16_t)((crc << 1) ^ 0x1021) : (uint16_t)(crc << 1); }
  return crc;
}

// Escritura / lectura little-endian
struct UcagBuf { uint8_t *p; size_t n = 0, cap;
  void u8(uint8_t v) { if (n < cap) p[n] = v; n++; }
  void u16(uint16_t v) { u8(v & 0xFF); u8(v >> 8); }
  void u32(uint32_t v) { u16(v & 0xFFFF); u16(v >> 16); } };
struct UcagLee { const uint8_t *p; size_t n = 0, len; bool ok = true;
  uint8_t u8() { if (n >= len) { ok = false; return 0; } return p[n++]; }
  uint16_t u16() { uint16_t a = u8(); return a | (uint16_t)(u8() << 8); }
  uint32_t u32() { uint32_t a = u16(); return a | ((uint32_t)u16() << 16); } };

inline size_t ucagCerrar(uint8_t *out, size_t lenCarga) {
  out[0] = UCAG_SYNC0; out[1] = UCAG_SYNC1; out[2] = (uint8_t)lenCarga;
  const uint16_t crc = ucagCrc16(out + 2, 1 + lenCarga);
  out[3 + lenCarga] = crc & 0xFF; out[4 + lenCarga] = crc >> 8;
  return 5 + lenCarga;
}

// Avión: arma una trama de DATOS. Devuelve los bytes escritos o 0.
inline size_t ucagEmpaquetarDatos(const UcagDatos &d, uint8_t *out, size_t cap) {
  if (cap < UCAG_MAX_TRAMA) return 0;
  UcagBuf b{out + 3, 0, UCAG_MAX_CARGA};
  b.u8(UCAG_VERSION); b.u8(UCAG_TIPO_DATOS); b.u16(d.seq); b.u32(d.t_ms); b.u16(d.mascara);
  if (d.hay(UC_POS)) { b.u32((uint32_t)d.lat_e7); b.u32((uint32_t)d.lon_e7); }
  if (d.hay(UC_ALT_GPS)) b.u16((uint16_t)d.alt_gps_dm);
  if (d.hay(UC_GS)) b.u16(d.gs_cms);
  if (d.hay(UC_CRS)) b.u16(d.crs_cdeg);
  if (d.hay(UC_VZ_GPS)) b.u16((uint16_t)d.vz_gps_cms);
  if (d.hay(UC_GPS_Q)) { b.u8(d.hacc_dm); b.u8(d.fix); b.u8(d.sats); }
  if (d.hay(UC_HDG)) b.u16(d.hdg_ddeg);
  if (d.hay(UC_VPIL)) b.u16(d.vpil_mv);
  if (d.hay(UC_ALT_BARO)) b.u16((uint16_t)d.alt_baro_dm);
  if (d.hay(UC_VZ_BARO)) b.u16((uint16_t)d.vz_baro_cms);
  if (d.hay(UC_ACT)) { b.u16((uint16_t)d.pitch_cdeg); b.u16((uint16_t)d.roll_cdeg); }
  if (d.hay(UC_ACEL)) { b.u16((uint16_t)d.nz_milli); b.u16((uint16_t)d.ax_cms2); }
  if (d.hay(UC_VBAT)) b.u16(d.vbat_mv);
  if (d.hay(UC_IBAT)) { b.u16((uint16_t)d.ibat_ca); b.u16(d.mah); }
  if (d.hay(UC_RC)) { b.u8(d.thr); b.u8((uint8_t)d.ele); }
  if (b.n > UCAG_MAX_CARGA) return 0;
  return ucagCerrar(out, b.n);
}
// Avión: arma una trama de ESTADO (cada ~5 s y cuando cambia algo).
inline size_t ucagEmpaquetarEstado(const UcagEstadoCaja &e, uint8_t *out, size_t cap) {
  if (cap < UCAG_MAX_TRAMA) return 0;
  UcagBuf b{out + 3, 0, UCAG_MAX_CARGA};
  b.u8(UCAG_VERSION); b.u8(UCAG_TIPO_ESTADO); b.u16(e.seq); b.u32(e.t_ms); b.u16(e.firmware); b.u16(e.vpil_mv); b.u8(e.fix); b.u8(e.sats);
  for (int i = 0; i < UCAG_NSENS; i++) { b.u8(e.s[i].estado); b.u8(e.s[i].edad_ds); b.u8(e.s[i].errores); b.u8(e.s[i].dir); }
  return ucagCerrar(out, b.n);
}

inline bool ucagLeerDatos(const uint8_t *c, size_t len, UcagDatos &d) {
  UcagLee r{c, 0, len}; if (r.u8() != UCAG_VERSION || r.u8() != UCAG_TIPO_DATOS) return false;
  d = UcagDatos(); d.seq = r.u16(); d.t_ms = r.u32(); d.mascara = r.u16();
  if (d.hay(UC_POS)) { d.lat_e7 = (int32_t)r.u32(); d.lon_e7 = (int32_t)r.u32(); }
  if (d.hay(UC_ALT_GPS)) d.alt_gps_dm = (int16_t)r.u16();
  if (d.hay(UC_GS)) d.gs_cms = r.u16();
  if (d.hay(UC_CRS)) d.crs_cdeg = r.u16();
  if (d.hay(UC_VZ_GPS)) d.vz_gps_cms = (int16_t)r.u16();
  if (d.hay(UC_GPS_Q)) { d.hacc_dm = r.u8(); d.fix = r.u8(); d.sats = r.u8(); }
  if (d.hay(UC_HDG)) d.hdg_ddeg = r.u16();
  if (d.hay(UC_VPIL)) d.vpil_mv = r.u16();
  if (d.hay(UC_ALT_BARO)) d.alt_baro_dm = (int16_t)r.u16();
  if (d.hay(UC_VZ_BARO)) d.vz_baro_cms = (int16_t)r.u16();
  if (d.hay(UC_ACT)) { d.pitch_cdeg = (int16_t)r.u16(); d.roll_cdeg = (int16_t)r.u16(); }
  if (d.hay(UC_ACEL)) { d.nz_milli = (int16_t)r.u16(); d.ax_cms2 = (int16_t)r.u16(); }
  if (d.hay(UC_VBAT)) d.vbat_mv = r.u16();
  if (d.hay(UC_IBAT)) { d.ibat_ca = (int16_t)r.u16(); d.mah = r.u16(); }
  if (d.hay(UC_RC)) { d.thr = r.u8(); d.ele = (int8_t)r.u8(); }
  return r.ok && r.n == len;
}
inline bool ucagLeerEstado(const uint8_t *c, size_t len, UcagEstadoCaja &e) {
  UcagLee r{c, 0, len}; if (r.u8() != UCAG_VERSION || r.u8() != UCAG_TIPO_ESTADO) return false;
  e = UcagEstadoCaja(); e.seq = r.u16(); e.t_ms = r.u32(); e.firmware = r.u16(); e.vpil_mv = r.u16(); e.fix = r.u8(); e.sats = r.u8();
  for (int i = 0; i < UCAG_NSENS; i++) { e.s[i].estado = r.u8(); e.s[i].edad_ds = r.u8(); e.s[i].errores = r.u8(); e.s[i].dir = r.u8(); }
  return r.ok && r.n == len;
}

// Tierra: busca tramas en un flujo de bytes (byte a byte). Devuelve 1 = DATOS, 2 = ESTADO, 0 = nada todavía.
struct UcagLector {
  uint8_t buf[UCAG_MAX_TRAMA]; size_t n = 0, total = 0; uint32_t buenas = 0, malas = 0;
  int meter(uint8_t b, UcagDatos &d, UcagEstadoCaja &e) {
    if (n == 0 && b != UCAG_SYNC0) return 0;
    if (n == 1 && b != UCAG_SYNC1) { n = (b == UCAG_SYNC0) ? 1 : 0; return 0; }
    if (n == 2) { if (b < 8 || b > UCAG_MAX_CARGA) { n = 0; malas++; return 0; } total = 5 + b; }
    buf[n++] = b;
    if (n < 3 || n < total) return 0;
    n = 0;
    const size_t len = buf[2];
    if ((buf[3 + len] | (buf[4 + len] << 8)) != ucagCrc16(buf + 2, 1 + len)) { malas++; return 0; }
    if (ucagLeerDatos(buf + 3, len, d)) { buenas++; return 1; }
    if (ucagLeerEstado(buf + 3, len, e)) { buenas++; return 2; }
    malas++; return 0;
  }
};

// ---- Líneas de texto que entienden el asistente y la web ---------------------------------------------------------
// $TLM,seq,t_ms,alt,vz,gs,crs,lat,lon,pitch,roll,ax,nz,thr,ele,vbat,fix,sats,rssi,snr,ibat,mah,vz_gps,hacc,hdg,vpil
// Lo que no llega va VACÍO. alt y vz son del barómetro si lo hay; si no, alt es la altura GPS y vz va vacío
// (la v_z del GPS va en vz_gps). rssi y snr los pone la estación (vacíos con el LR02, que no los da).
inline int ucagLineaTLM(const UcagDatos &d, char *out, size_t cap, const char *rssi = "", const char *snr = "") {
  char f[26][16]; for (auto &x : f) x[0] = 0;
  const bool fijo = d.hay(UC_POS) && !(d.lat_e7 == 0 && d.lon_e7 == 0) && (!d.hay(UC_GPS_Q) || d.fix >= 2);
  if (d.hay(UC_ALT_BARO)) snprintf(f[2], 16, "%.1f", d.alt_baro_dm / 10.0); else if (d.hay(UC_ALT_GPS) && fijo) snprintf(f[2], 16, "%.1f", d.alt_gps_dm / 10.0);
  if (d.hay(UC_VZ_BARO)) snprintf(f[3], 16, "%.2f", d.vz_baro_cms / 100.0);
  if (d.hay(UC_GS)) snprintf(f[4], 16, "%.2f", d.gs_cms / 100.0);
  if (d.hay(UC_CRS)) snprintf(f[5], 16, "%.1f", d.crs_cdeg / 100.0);
  if (fijo) { snprintf(f[6], 16, "%.7f", d.lat_e7 / 1e7); snprintf(f[7], 16, "%.7f", d.lon_e7 / 1e7); }
  if (d.hay(UC_ACT)) { snprintf(f[8], 16, "%.2f", d.pitch_cdeg / 100.0); snprintf(f[9], 16, "%.2f", d.roll_cdeg / 100.0); }
  if (d.hay(UC_ACEL)) { snprintf(f[10], 16, "%.2f", d.ax_cms2 / 100.0); snprintf(f[11], 16, "%.3f", d.nz_milli / 1000.0); }
  if (d.hay(UC_RC)) { snprintf(f[12], 16, "%u", (unsigned)d.thr); snprintf(f[13], 16, "%d", (int)d.ele); }
  if (d.hay(UC_VBAT)) snprintf(f[14], 16, "%.3f", d.vbat_mv / 1000.0);
  if (d.hay(UC_GPS_Q)) { snprintf(f[15], 16, "%u", (unsigned)d.fix); snprintf(f[16], 16, "%u", (unsigned)d.sats); }
  snprintf(f[17], 16, "%s", rssi); snprintf(f[18], 16, "%s", snr);
  if (d.hay(UC_IBAT)) { snprintf(f[19], 16, "%.2f", d.ibat_ca / 100.0); snprintf(f[20], 16, "%u", (unsigned)d.mah); }
  if (d.hay(UC_VZ_GPS)) snprintf(f[21], 16, "%.2f", d.vz_gps_cms / 100.0);
  if (d.hay(UC_GPS_Q) && d.hacc_dm != 255) snprintf(f[22], 16, "%.1f", d.hacc_dm / 10.0);
  if (d.hay(UC_HDG)) snprintf(f[23], 16, "%.1f", d.hdg_ddeg / 10.0);
  if (d.hay(UC_VPIL)) snprintf(f[24], 16, "%.2f", d.vpil_mv / 1000.0);
  int n = snprintf(out, cap, "$TLM,%u,%lu", (unsigned)d.seq, (unsigned long)d.t_ms);
  for (int i = 2; i < 25 && n > 0 && (size_t)n < cap; i++) n += snprintf(out + n, cap - n, ",%s", f[i]);
  return n;
}
// $SEN,seq,t_ms,firmware,vpil,fix,sats,imu=estado/edad_s/errores/dir,baro=…,gps=…,mag=…,ina=…,sd=…,pilas=…
// estado: ok | fallo | no | sin (sin datos); edad en s (vacía si ≥ 25,5 s); dir en hex (I2C) o vacía.
inline int ucagLineaSEN(const UcagEstadoCaja &e, char *out, size_t cap) {
  int n = snprintf(out, cap, "$SEN,%u,%lu,%u.%u,", (unsigned)e.seq, (unsigned long)e.t_ms, (unsigned)(e.firmware >> 8), (unsigned)(e.firmware & 0xFF));
  if (e.vpil_mv != 0xFFFF) n += snprintf(out + n, cap - n, "%.2f", e.vpil_mv / 1000.0);
  n += snprintf(out + n, cap - n, ",%u,%u", (unsigned)e.fix, (unsigned)e.sats);
  for (int i = 0; i < UCAG_NSENS && (size_t)n < cap; i++) {
    const UcagSensorEstado &s = e.s[i];
    char edad[8] = "", dir[6] = "";
    if (s.edad_ds != 255) snprintf(edad, sizeof edad, "%.1f", s.edad_ds / 10.0);
    if (s.dir) snprintf(dir, sizeof dir, "%02X", s.dir);
    n += snprintf(out + n, cap - n, ",%s=%s/%s/%u/%s", UCAG_SENS_NOMBRE[i], UCAG_EST_NOMBRE[s.estado & 3], edad, (unsigned)s.errores, dir);
  }
  return n;
}

// ---- Salud de cada sensor (a bordo) --------------------------------------------------------------------------------
// detectado al arrancar → OK; cada lectura buena: ultimoOk = ahora, fallosSeguidos = 0; cada lectura mala: errores++ y
// fallosSeguidos++. Con 5 fallos seguidos o sin dato bueno en «plazoMs», pasa a FALLO y se sigue con los demás;
// el programa lo reintenta (reinicia el sensor) cada «reintentoMs». Un sensor no detectado nunca da error.
struct UcagSalud {
  uint8_t estado = UE_NO, dir = 0, errores = 0, fallosSeguidos = 0; uint32_t ultimoOk = 0, ultimoReintento = 0, plazoMs = 2000;
  void detectado(uint32_t ahora, uint8_t d = 0) { estado = UE_OK; dir = d; ultimoOk = ahora; fallosSeguidos = 0; }
  void bien(uint32_t ahora) { ultimoOk = ahora; fallosSeguidos = 0; if (estado != UE_NO) estado = UE_OK; }
  void mal() { if (errores < 255) errores++; if (++fallosSeguidos >= 5 && estado == UE_OK) estado = UE_FALLO; }
  // Llamar a menudo: si hace mucho que no hay dato bueno, FALLO. Devuelve true si toca reintentar ahora.
  bool revisar(uint32_t ahora, uint32_t reintentoMs = 5000) {
    // con signo: «ahora» se toma al principio del bucle y un dato bueno puede llegar después (ultimoOk > ahora);
    // sin signo, la resta daría un número enorme y marcaría FALLO justo al recibir un dato bueno.
    if (estado == UE_OK && ultimoOk && (int32_t)(ahora - ultimoOk) > 0 && (uint32_t)(ahora - ultimoOk) > plazoMs) estado = UE_FALLO;
    if (estado == UE_FALLO && ahora - ultimoReintento >= reintentoMs) { ultimoReintento = ahora; return true; }
    return false;
  }
  bool vale() const { return estado == UE_OK; }
  UcagSensorEstado paraEstado(uint32_t ahora) const {
    UcagSensorEstado s; s.estado = estado; s.errores = errores; s.dir = dir;
    const uint32_t e = (estado == UE_NO || !ultimoOk) ? 0xFFFFFFFF : (ahora - ultimoOk) / 100;
    s.edad_ds = e > 254 ? 255 : (uint8_t)e; return s;
  }
};

// ---------------------------------------------------------------------------------------------------------------
// Tiempo en el aire de un paquete LoRa (Semtech AN1200.13), ms. sf 7..12, bw en kHz, cr 1..4 (4/5..4/8).
inline double ucagToaMs(int bytes, int sf, double bwKHz, int cr = 1, int preambulo = 8, bool cabecera = true, bool crc = true) {
  const double ts = (double)(1 << sf) / bwKHz;
  const int de = (ts > 16.0) ? 1 : 0;
  const double num = 8.0 * bytes - 4.0 * sf + 28 + (crc ? 16 : 0) - (cabecera ? 0 : 20);
  double nPayload = ceil(num / (4.0 * (sf - 2 * de))) * (cr + 4); if (nPayload < 0) nPayload = 0;
  return (preambulo + 4.25 + 8 + nPayload) * ts;
}

// Limitador de ciclo de trabajo (cubo de fichas): en media nunca más del «ciclo» (0,10 = 10 %) emitiendo.
struct UcagCiclo {
  double ciclo, reservaMs, saldo; uint32_t ultimo; bool iniciado = false;
  explicit UcagCiclo(double ciclo_ = 0.10, double reservaMs_ = 3000) : ciclo(ciclo_), reservaMs(reservaMs_), saldo(reservaMs_), ultimo(0) {}
  bool puedo(uint32_t ahoraMs, double toaMs) {
    if (!iniciado) { iniciado = true; ultimo = ahoraMs; }
    saldo += (double)(uint32_t)(ahoraMs - ultimo) * ciclo; ultimo = ahoraMs;
    if (saldo > reservaMs) saldo = reservaMs;
    if (saldo < toaMs) return false;
    saldo -= toaMs; return true;
  }
};

// Calibración de la brújula (hard-iron + soft-iron diagonal) girando el avión en todas direcciones.
struct UcagCalMag {
  float mn[3], mx[3]; int muestras = 0;
  void empezar() { for (int i = 0; i < 3; i++) { mn[i] = 1e9f; mx[i] = -1e9f; } muestras = 0; }
  void meter(const float m[3]) { for (int i = 0; i < 3; i++) { if (m[i] < mn[i]) mn[i] = m[i]; if (m[i] > mx[i]) mx[i] = m[i]; } muestras++; }
  bool resultado(float off[3], float esc[3]) const {
    float r[3], rm = 0;
    for (int i = 0; i < 3; i++) { r[i] = (mx[i] - mn[i]) / 2; rm += r[i] / 3; }
    for (int i = 0; i < 3; i++) if (!(r[i] > 0.25f * rm) || muestras < 50) return false;
    for (int i = 0; i < 3; i++) { off[i] = (mx[i] + mn[i]) / 2; esc[i] = rm / r[i]; }
    return true;
  }
};

// Rumbo de proa magnético (0..360) con el avión nivelado; con IMU, compensado con cabeceo y alabeo (grados).
inline float ucagRumbo(const float m[3], float decl = 0, float pitchDeg = 0, float rollDeg = 0) {
  const float p = pitchDeg * 0.0174533f, r = rollDeg * 0.0174533f;
  const float xh = m[0] * cosf(p) + m[1] * sinf(r) * sinf(p) + m[2] * cosf(r) * sinf(p);
  const float yh = m[1] * cosf(r) - m[2] * sinf(r);
  float h = atan2f(-yh, xh) * 57.2957795f + decl;
  while (h < 0) h += 360;
  while (h >= 360) h -= 360;
  return h;
}

// Media de las primeras muestras buenas para fijar la altura de arranque (GPS con hAcc < límite, o barómetro).
struct UcagAltRef {
  double suma = 0; int n = 0, objetivo; float limiteHacc; bool fijada = false; double ref = 0;
  explicit UcagAltRef(int objetivo_ = 50, float limiteHacc_ = 5.0f) : objetivo(objetivo_), limiteHacc(limiteHacc_) {}
  void meter(double h, float hacc = 0, int fix = 3) {
    if (fijada || fix < 3 || !(hacc < limiteHacc)) return;
    suma += h; if (++n >= objetivo) { ref = suma / n; fijada = true; }
  }
};

// Altura barométrica (fórmula internacional) a partir de la presión y la de referencia, en m.
inline double ucagAlturaBaro(double pPa, double p0Pa) { return 44330.0 * (1.0 - pow(pPa / p0Pa, 1.0 / 5.255)); }
