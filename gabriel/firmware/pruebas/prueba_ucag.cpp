// Prueba en el PC de la lógica de ucag.h (protocolo 2: datos con máscara + estado de los sensores):
//   g++ -std=c++17 -Wall -Wextra -O2 -o /tmp/prueba_ucag prueba_ucag.cpp && /tmp/prueba_ucag
// Con «--fixture fichero» escribe tramas de ejemplo (hex) y la línea esperada, que la prueba del asistente
// (asistente/pruebas/capacidades.test.mjs) decodifica con la copia en JavaScript.
#include "../caja_avion/ucag.h"
#include <cstdio>
#include <cstring>
#include <vector>

static int fallos = 0;
#define COMPRUEBA(c, ...) do { if (!(c)) { fallos++; printf("FALLO %s:%d: ", __FILE__, __LINE__); printf(__VA_ARGS__); printf("\n"); } } while (0)

// Combinaciones de sensores de la caja: todo, solo GPS (+ pilas), GPS + brújula, IMU + baro sin GPS, nada
static UcagDatos datos(int combo, uint16_t seq, uint32_t t) {
  UcagDatos d; d.seq = seq; d.t_ms = t;
  const bool gps = combo == 0 || combo == 1 || combo == 2, mag = combo == 0 || combo == 2, imu = combo == 0 || combo == 3, baro = imu, ina = combo == 0;
  if (gps) { d.lat_e7 = 365296123 + seq * 37; d.lon_e7 = -62156456 - seq * 11; d.alt_gps_dm = 123; d.gs_cms = 1450; d.crs_cdeg = 7512; d.vz_gps_cms = -87; d.hacc_dm = 14; d.fix = 3; d.sats = 14;
    for (UcagCampo c : {UC_POS, UC_ALT_GPS, UC_GS, UC_CRS, UC_VZ_GPS, UC_GPS_Q}) d.poner(c); }
  if (mag) { d.hdg_ddeg = 812; d.poner(UC_HDG); }
  if (combo != 4) { d.vpil_mv = 4380; d.poner(UC_VPIL); }
  if (baro) { d.alt_baro_dm = 118; d.vz_baro_cms = -92; d.poner(UC_ALT_BARO); d.poner(UC_VZ_BARO); }
  if (imu) { d.pitch_cdeg = 512; d.roll_cdeg = -1530; d.nz_milli = 1034; d.ax_cms2 = -45; d.poner(UC_ACT); d.poner(UC_ACEL); }
  if (ina) { d.vbat_mv = 11840; d.ibat_ca = 1234; d.mah = 456; d.thr = 62; d.ele = -12; d.poner(UC_VBAT); d.poner(UC_IBAT); d.poner(UC_RC); }
  return d;
}

int main(int argc, char **argv) {
  COMPRUEBA(ucagCrc16((const uint8_t *)"123456789", 9) == 0x29B1, "CRC");
  uint8_t t[UCAG_MAX_TRAMA]; char linea[300];
  // Tamaños: solo viajan los campos que hay
  const size_t esperado[5] = {3 + 10 + 8 + 2 + 2 + 2 + 2 + 3 + 2 + 2 + 2 + 2 + 4 + 4 + 2 + 4 + 2 + 2, 3 + 10 + 8 + 2 + 2 + 2 + 2 + 3 + 2 + 2, 3 + 10 + 21 + 2 + 2, 3 + 10 + 2 + 2 + 2 + 4 + 4 + 2, 3 + 10 + 2};
  for (int k = 0; k < 5; k++) { size_t n = ucagEmpaquetarDatos(datos(k, 1, 1000), t, sizeof t); COMPRUEBA(n == esperado[k], "combinación %d: %zu bytes (esperaba %zu)", k, n, esperado[k]); }
  // Flujo con basura, una trama corrompida, datos y estado intercalados
  std::vector<uint8_t> flujo = {0x00, 0xA7, 0x11, 0x3C, 0xA7};
  for (int i = 0; i < 3; i++) { size_t n = ucagEmpaquetarDatos(datos(i, 100 + i, 5000 + 500 * i), t, sizeof t); if (i == 1) t[12] ^= 0x40; flujo.insert(flujo.end(), t, t + n); }
  UcagEstadoCaja e; e.seq = 7; e.t_ms = 6000; e.vpil_mv = 4400; e.fix = 3; e.sats = 12;
  UcagSalud S[UCAG_NSENS]; S[US_GPS].detectado(0); S[US_MAG].detectado(0, 0x0D); S[US_PILAS].detectado(0);
  S[US_GPS].bien(5900); S[US_MAG].bien(5950); S[US_PILAS].bien(6000);
  for (int i = 0; i < UCAG_NSENS; i++) e.s[i] = S[i].paraEstado(6000);
  size_t ne = ucagEmpaquetarEstado(e, t, sizeof t); flujo.insert(flujo.end(), t, t + ne);
  UcagLector L; UcagDatos d; UcagEstadoCaja ee; std::vector<UcagDatos> ok; int estados = 0;
  for (uint8_t b : flujo) { int r = L.meter(b, d, ee); if (r == 1) ok.push_back(d); if (r == 2) estados++; }
  COMPRUEBA(ok.size() == 2 && L.malas == 1 && estados == 1, "buenas %zu, malas %u, estados %d", ok.size(), L.malas, estados);
  COMPRUEBA(ok.size() == 2 && ok[0].seq == 100 && ok[1].seq == 102 && ok[1].mascara == datos(2, 0, 0).mascara, "contenido");
  ucagLineaTLM(ok[0], linea, sizeof linea);
  COMPRUEBA(!strcmp(linea, "$TLM,100,5000,11.8,-0.92,14.50,75.1,36.5299823,-6.2157556,5.12,-15.30,-0.45,1.034,62,-12,11.840,3,14,,,12.34,456,-0.87,1.4,81.2,4.38"), "línea completa\n  %s", linea);
  ucagLineaTLM(ok[1], linea, sizeof linea);
  COMPRUEBA(!strcmp(linea, "$TLM,102,6000,12.3,,14.50,75.1,36.5299897,-6.2157578,,,,,,,,3,14,,,,,-0.87,1.4,81.2,4.38"), "línea GPS + brújula\n  %s", linea);
  ucagLineaTLM(datos(3, 5, 10), linea, sizeof linea);
  COMPRUEBA(!strcmp(linea, "$TLM,5,10,11.8,-0.92,,,,,5.12,-15.30,-0.45,1.034,,,,,,,,,,,,,4.38"), "línea IMU + baro sin GPS\n  %s", linea);
  ucagLineaTLM(datos(4, 6, 20), linea, sizeof linea);
  COMPRUEBA(!strcmp(linea, "$TLM,6,20,,,,,,,,,,,,,,,,,,,,,,,"), "línea sin nada\n  %s", linea);
  ucagLineaSEN(ee, linea, sizeof linea);
  COMPRUEBA(!strcmp(linea, "$SEN,7,6000,2.0,4.40,3,12,imu=no//0/,baro=no//0/,gps=ok/0.1/0/,mag=ok/0.0/0/0D,ina=no//0/,sd=no//0/,pilas=ok/0.0/0/"), "línea de estado\n  %s", linea);
  // Salud: 5 fallos seguidos → FALLO; sin dato bueno en el plazo → FALLO; reintento cada 5 s; al volver → OK
  UcagSalud s; s.detectado(0, 0x76);
  for (int i = 0; i < 4; i++) s.mal();
  COMPRUEBA(s.estado == UE_OK, "4 fallos aún OK");
  s.mal(); COMPRUEBA(s.estado == UE_FALLO && s.errores == 5, "5 fallos → FALLO");
  COMPRUEBA(s.revisar(10000) && !s.revisar(12000) && s.revisar(15000), "reintentos cada 5 s");
  s.bien(15100); COMPRUEBA(s.estado == UE_OK, "vuelve a OK");
  COMPRUEBA(s.revisar(16000) == false && s.estado == UE_OK && (s.revisar(17200), s.estado == UE_FALLO), "sin dato bueno 2 s → FALLO");
  UcagSalud nada; nada.mal(); COMPRUEBA(nada.estado == UE_NO, "un sensor no detectado no pasa a FALLO");
  COMPRUEBA(nada.paraEstado(1000).edad_ds == 255, "edad desconocida");
  // Tiempo en el aire (Semtech) y ciclo de trabajo
  COMPRUEBA(fabs(ucagToaMs(36, 7, 125) - 77.1) < 0.2 && fabs(ucagToaMs(36, 9, 125) - 267.3) < 0.2 && fabs(ucagToaMs(36, 12, 125) - 1974.3) < 0.5, "ToA");
  printf("Tiempo en el aire (CR 4/5, preámbulo 8, +4 B del LR02), según los sensores que haya:\n  sensores                 bytes  SF7/125   ciclo 1 Hz   SF7/250  ciclo 2 Hz\n");
  const char *nom[5] = {"todos", "solo GPS + pilas", "GPS + brújula + pilas", "IMU + baro + pilas", "ninguno"};
  for (int k = 0; k < 5; k++) { const int b = (int)ucagEmpaquetarDatos(datos(k, 1, 1), t, sizeof t) + 4; const double a = ucagToaMs(b, 7, 125), c = ucagToaMs(b, 7, 250); printf("  %-23s %5d  %6.1f ms  %6.1f %%   %6.1f ms  %6.1f %%\n", nom[k], b, a, a / 10, c, c / 5); }
  { const int b = (int)ne + 4; printf("  estado (cada 5 s)       %5d  %6.1f ms  %6.1f %% de media\n", b, ucagToaMs(b, 7, 125), ucagToaMs(b, 7, 125) / 50); }
  UcagCiclo C(0.10, 3000); double aire = 0; for (uint32_t ms = 0; ms < 3600000; ms += 200) if (C.puedo(ms, 77.1)) aire += 77.1;
  COMPRUEBA((aire - 3000) / 3600000.0 <= 0.1, "ciclo %.2f %%", aire / 36000);
  // Brújula, rumbo (también compensado con la inclinación) y altura
  UcagCalMag M; M.empezar();
  for (int i = 0; i < 400; i++) { const float a = (i % 40) * 0.15708f, b = (i / 40) * 0.34907f - 1.5708f; const float m[3] = {30 + 200 * cosf(a) * cosf(b), -50 + 150 * sinf(a) * cosf(b), 10 + 180 * sinf(b)}; M.meter(m); }
  float off[3], esc[3]; COMPRUEBA(M.resultado(off, esc) && fabs(off[0] - 30) < 2 && fabs(off[1] + 50) < 2, "calibración");
  { const float n[3] = {1, 0, 0}, e2[3] = {0, -1, 0}; COMPRUEBA(fabs(ucagRumbo(n)) < 0.01 && fabs(ucagRumbo(e2) - 90) < 0.01, "rumbo"); }
  { // campo con inclinación magnética (0,4 horizontal, 0,9 hacia abajo), avión al norte con 20° de cabeceo: sin compensar sale mal
    const float p = 20 * 0.0174533f, m[3] = {0.4f * cosf(p) - 0.9f * sinf(p), 0, 0.4f * sinf(p) + 0.9f * cosf(p)};
    COMPRUEBA(fabs(ucagRumbo(m, 0, 20, 0)) < 0.5f || fabs(ucagRumbo(m, 0, 20, 0) - 360) < 0.5f, "rumbo compensado %.1f", ucagRumbo(m, 0, 20, 0)); }
  COMPRUEBA(fabs(ucagAlturaBaro(101325 * pow(1 - 100 / 44330.0, 5.255), 101325) - 100) < 0.01, "altura barométrica");
  UcagAltRef R(5, 3.0f); R.meter(40, 9, 3); for (int i = 0; i < 5; i++) R.meter(50 + i, 1.5f, 3);
  COMPRUEBA(R.fijada && fabs(R.ref - 52) < 1e-9, "altura de arranque");

  if (argc == 3 && !strcmp(argv[1], "--fixture")) {
    FILE *f = fopen(argv[2], "w");
    fprintf(f, "# Generado por firmware/ucaair_caja_avion/pruebas/prueba_ucag.cpp: trama en hex | línea esperada\n");
    for (int k = 0; k < 5; k++) { UcagDatos x = datos(k, 65534 + k, 4294967000u + 400 * k); size_t n = ucagEmpaquetarDatos(x, t, sizeof t); for (size_t i = 0; i < n; i++) fprintf(f, "%02X", t[i]); ucagLineaTLM(x, linea, sizeof linea); fprintf(f, " | %s\n", linea); }
    ucagEmpaquetarEstado(ee, t, sizeof t);
    for (size_t i = 0; i < ne; i++) fprintf(f, "%02X", t[i]);
    ucagLineaSEN(ee, linea, sizeof linea); fprintf(f, " | %s\n", linea);
    fclose(f); printf("Tramas de ejemplo en %s\n", argv[2]);
  }
  printf(fallos ? "\n%d FALLOS\n" : "\nTODO BIEN\n", fallos);
  return fallos ? 1 : 0;
}
