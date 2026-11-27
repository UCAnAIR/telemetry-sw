// UCA&Air · caja del avión (firmware 2.0) · ESP32-C3 + radio DX-LR02 (LoRa transparente, 433 MHz)
// --------------------------------------------------------------------------------------------------------
// UN solo programa para cualquier combinación de sensores: al arrancar DETECTA lo que hay y vuela con eso.
//   · I2C: IMU BMI160 (0x68/0x69), barómetro BMP280 (0x76/0x77), brújula QMC5883L (0x0D) / HMC5883L (0x1E) /
//     QMC5883P (0x2C), corriente y tensión INA219 (0x40–0x4F).
//   · GPS u-blox M10 (HGLRC M100-5883) por UART: se da por conectado si llegan tramas UBX válidas.
//   · microSD por SPI (si se ponen sus pines): se da por conectada si monta.
//   · Pilas de la electrónica por un divisor en el ADC.
// Manda por radio tramas de DATOS con una máscara de los campos que van (solo los de sensores que funcionan) y,
// cada 5 s o cuando algo cambia, una trama de ESTADO con cada sensor: detectado, salud (último dato bueno hace
// X ms, errores I2C), dirección I2C, fijo GPS, satélites, versión de firmware y tensión de las pilas.
// Si un sensor deja de responder en vuelo, se marca con fallos, se sigue con el resto y se reintenta cada 5 s.
// Formato: ucag.h (probado con g++ en ../pruebas). En tierra, el asistente lo entiende solo (sin ajustes).
//
// PROBADO en la placa ESPC3-12 V1.0 (Ai-Thinker ESP-C3-12F, chip USB CH340) el 27/11/2026, con el núcleo esp32 3.3.x,
// GPS HGLRC M100-5883 (sin brújula) y DX-LR02-433T22D: GPS a 5 Hz y tramas recibidas en tierra por radio.
//
// IDE de Arduino 2 · paquete «esp32» de Espressif (3.x) · placa «ESP32C3 Dev Module»
//   USB CDC On Boot: Disabled (placa con chip USB) · Flash Mode: DIO · Upload Speed: 115200 si falla la carga
// Librería: «SparkFun u-blox GNSS v3». Wire, SPI, SD, Preferences y LittleFS vienen con el núcleo.

#include <Arduino.h>
#include <Wire.h>
#include <SPI.h>
#include <SD.h>
#include <Preferences.h>
#include <LittleFS.h>
#include <WiFi.h>
#include <SparkFun_u-blox_GNSS_v3.h>
#include "ucag.h"

// =============================== CONFIGURACIÓN (cambiar aquí) ===============================
// 0 = USB nativo (SuperMini): UART0 (GPIO20/21) libre para el LR02.
// 1 = con chip USB-UART (CP2102/CH340, ESPC3-12): UART0 ocupada → UART1 COMPARTIDA: entrada = GPS, salida = LR02 (9600).
#define PLACA_CON_PUENTE_USB  1   // placa ESPC3-12 V1.0 (ESP-C3-12F) con chip USB-UART
// Pines (ver GUIA_PUESTA_EN_MARCHA.txt). No usar GPIO2, 8 y 9 para nada que tire a nivel bajo al arrancar.
#define PIN_GPS_RX     5
#define PIN_GPS_TX     6
#define PIN_SDA        7
#define PIN_SCL        10
#define PIN_LR02_RX    1    // ESPC3-12: GPIO1 ← TXD del LR02 (solo al arrancar, para configurarlo y comprobarlo)
#define PIN_LR02_TX    4    // ESPC3-12: GPIO4 → RXD del LR02 (salida de la UART1 compartida)
#define PIN_LR02_AUX   -1   // opcional; comprobar en el manual qué nivel indica «libre»
#define PIN_VPIL       3    // divisor 100k/100k; -1 = no se mide
#define DIVISOR_VPIL   2.0f
#define PIN_SD_CS      -1   // microSD por SPI (p. ej. 4, con SCK/MISO/MOSI por defecto del C3); -1 = sin SD
#define PIN_BOTON      9    // BOOT (solo se lee después de arrancar)
#define PIN_LED        8
#define LED_ACTIVO_BAJO 1
#define SHUNT_OHM      0.1f // resistencia de medida del módulo INA219 (R100 = 0,1 Ω; los de alta corriente, 0,01)
// Radio
#define LR02_BAUD      9600
#define TX_HZ          1    // tramas por segundo pedidas (el programa baja si la trama no cabe en el 10 %)
#define AIRE_SF        7
#define AIRE_BW_KHZ    125
// Límites legales (España, banda ICM 433,05–434,79 MHz, CNAF UN-30: ≤10 mW p.r.a., ≤10 % del tiempo).
// La caja configura el LR02 en CADA arranque y lee lo que el módulo dice tener: si no cumple, NO emite.
#define LR02_POTENCIA_DBM 10   // AT+POWE (0–22). Máximo legal: 10
#define LR02_CANAL     1       // AT+CHANNEL: f = 433,0 + 1,4·canal MHz → 01 = 434,4 MHz (el único que cabe en la banda)
#define LR02_NIVEL     5       // AT+LEVEL: 5 = SF7 y 125 kHz
#define AIRE_CR        2    // 4/6, el del LR02 («Coding rate:2» en AT+HELP)
#define BYTES_EXTRA_LR02 4
#define CICLO_MAX      0.10
#define CICLO_DATOS    0.085 // se deja ~1,5 % para las tramas de estado
// GPS, IMU y grabación
#define GPS_BAUD       115200
#define GPS_HZ         10
#define IMU_HZ         100
#define LOG_HZ         5
#define DECLINACION_DEG 0.5f
// Ejes de la IMU y la brújula respecto al avión (x adelante, y derecha, z abajo)
#define EJE_X(v) ( (v)[0])
#define EJE_Y(v) ( (v)[1])
#define EJE_Z(v) ( (v)[2])
// ============================================================================================
// Candados: si alguien cambia los números de arriba a algo ilegal, el programa NO compila.
#define LR02_F_KHZ (433000L + 1400L * LR02_CANAL)
static_assert(LR02_POTENCIA_DBM >= 0 && LR02_POTENCIA_DBM <= 10, "Potencia ilegal: en 433 MHz el maximo es 10 dBm (10 mW)");
static_assert(LR02_F_KHZ * 2 - AIRE_BW_KHZ >= 433050L * 2 && LR02_F_KHZ * 2 + AIRE_BW_KHZ <= 434790L * 2, "Canal ilegal: la senal se sale de 433,05-434,79 MHz");
static_assert(12 - LR02_NIVEL == AIRE_SF && AIRE_BW_KHZ == 125, "AT+LEVEL no coincide con AIRE_SF/AIRE_BW_KHZ (el calculo del 10 % saldria mal)");
static_assert(CICLO_MAX <= 0.10, "Ciclo de trabajo ilegal: maximo 10 %");

#define ARCHIVO_LOG "/vuelo.bin"

SFE_UBLOX_GNSS_SERIAL gnss;
Preferences prefs;
#if !PLACA_CON_PUENTE_USB
HardwareSerial &LR02 = Serial0;
#endif

UcagSalud salud[UCAG_NSENS];
uint8_t estadoAnterior[UCAG_NSENS];
UcagCiclo ciclo(CICLO_MAX, 3000);
uint16_t seq = 0, seqEstado = 0;
uint32_t enviadas = 0, saltadas = 0, grabados = 0;
bool radioOn = false, logOn = true, lr02Legal = false;   // la radio solo se enciende si el LR02 se ha comprobado legal
File logF, sdF; uint32_t ultimoFlush = 0;

// ---- GPS
struct { int32_t lat = 0, lon = 0, hMSL = 0, gSpeed = 0, headMot = 0, velD = 0; uint32_t hAcc = 0xFFFFFFFF; uint8_t fix = 0, sats = 0; } gps;
UcagAltRef altRefGps(GPS_HZ * 5, 5.0f);
// ---- IMU
uint8_t imuDir = 0; float gyrBias[3] = {0, 0, 0}; float pitch = 0, roll = 0, nz = 1, ax = 0; bool imuIniciada = false;
// ---- barómetro
uint8_t bmpDir = 0; struct { uint16_t T1; int16_t T2, T3; uint16_t P1; int16_t P2, P3, P4, P5, P6, P7, P8, P9; } bc; double p0 = 0, altBaro = 0, vzBaro = 0; int nP0 = 0;
// ---- brújula
enum MagTipo { MAG_NADA, MAG_QMC5883L, MAG_HMC5883L, MAG_QMC5883P }; MagTipo magTipo = MAG_NADA; uint8_t magDir = 0;
float magOff[3] = {0, 0, 0}, magEsc[3] = {1, 1, 1}; bool magCal = false; float rumbo = NAN; UcagCalMag calMag; bool calibrando = false; uint32_t calFin = 0;
// ---- INA219
uint8_t inaDir = 0; float vbat = 0, ibat = 0; double mah = 0;

void led(bool on) { if (PIN_LED >= 0) digitalWrite(PIN_LED, (on ^ LED_ACTIVO_BAJO) ? HIGH : LOW); }

// ----------------------------------------------------------------- I2C
bool i2cHay(uint8_t d) { Wire.beginTransmission(d); return Wire.endTransmission() == 0; }
bool i2cEsc(uint8_t d, uint8_t r, uint8_t v) { Wire.beginTransmission(d); Wire.write(r); Wire.write(v); return Wire.endTransmission() == 0; }
bool i2cLeer(uint8_t d, uint8_t r, uint8_t *b, uint8_t n) {
  Wire.beginTransmission(d); Wire.write(r); if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(d, n) != n) return false; for (uint8_t i = 0; i < n; i++) b[i] = Wire.read(); return true;
}
uint8_t i2cId(uint8_t d, uint8_t r) { uint8_t v = 0; i2cLeer(d, r, &v, 1); return v; }

// ----------------------------------------------------------------- LR02
#if PLACA_CON_PUENTE_USB
// Placa con chip USB: la UART0 es del USB. La UART1 se COMPARTE: entrada = GPS (IO5), salida = LR02 (IO4), las dos a 9600.
// (El envío «por software» en IO4 se probó en la placa y no funciona: el LR02 no lo entiende.)
const bool uartCompartida = true;
void lr02Escribir(const uint8_t *d, size_t n) { Serial1.write(d, n); }
#else
const bool uartCompartida = false;
void lr02Escribir(const uint8_t *d, size_t n) { LR02.write(d, n); }
#endif
bool lr02Libre() { return PIN_LR02_AUX < 0 || digitalRead(PIN_LR02_AUX) == HIGH; }

// Configuración legal del LR02 al arrancar. La UART1 se presta un momento al LR02 (RX=GPIO1, TX=GPIO4)
// y después vuelve al GPS. Devuelve true solo si el módulo CONFIRMA potencia ≤10 dBm, frecuencia en banda y SF7.
String lr02Leer(uint32_t ms) { String r; uint32_t t0 = millis(), ult = millis(); while (millis() - t0 < ms) { while (Serial1.available()) { r += (char)Serial1.read(); ult = millis(); } if (r.length() && millis() - ult > 150) break; delay(2); } return r; }
String lr02At(const char *cmd, uint32_t ms = 800, bool fin = true) { while (Serial1.available()) Serial1.read(); Serial1.print(cmd); if (fin) Serial1.print("\r\n"); String r = lr02Leer(ms); String v = r; v.replace("\r", " "); v.replace("\n", " "); Serial.printf("#   LR02 < %s  > %s\n", cmd, v.c_str()); return r; }
bool lr02EntrarAt() {   // «+++» con fin de línea (comprobado con el LR02 V2.2.0)
  for (int i = 0; i < 4; i++) {
    String r = lr02At("+++", 1200, true);   // este LR02 (V2.2.0) solo entra con fin de línea; sin él, emitiría «+++» por radio
    if (r.indexOf("Entry") >= 0) return true;
    if (r.indexOf("Exit") >= 0 || r.indexOf("Pow") >= 0) delay(2000);   // salió del modo AT o se ha reiniciado: esperar
  }
  return false;
}
long lr02Num(const String &r, const char *clave) { int i = r.indexOf(clave); if (i < 0) return -1; i += strlen(clave); while (i < (int)r.length() && !isDigit(r[i])) i++; long v = 0; bool hay = false; while (i < (int)r.length() && isDigit(r[i])) { v = v * 10 + (r[i] - '0'); i++; hay = true; } return hay ? v : -1; }
bool lr02ConfigurarLegal() {
  if (PIN_LR02_RX < 0) { Serial.println(F("# LR02: sin cable de vuelta (PIN_LR02_RX) no se puede comprobar → radio APAGADA")); return false; }
  Serial.println(F("# LR02: configurando potencia, canal y velocidad legales…"));
  Serial1.begin(LR02_BAUD, SERIAL_8N1, PIN_LR02_RX, PIN_LR02_TX); delay(300); lr02Leer(300);
  bool ok = false;
  if (!lr02EntrarAt()) Serial.println(F("# LR02: no contesta a +++ (¿cableado TXD→GPIO1, RXD→GPIO4, 5V, GND?)"));
  else {
    char c[24];
    snprintf(c, sizeof c, "AT+POWE%d", LR02_POTENCIA_DBM); lr02At(c);
    snprintf(c, sizeof c, "AT+CHANNEL%02X", LR02_CANAL); lr02At(c);
    snprintf(c, sizeof c, "AT+LEVEL%d", LR02_NIVEL); lr02At(c);
    lr02At("AT+MODE0");
    lr02At("AT+RESET", 1500); delay(1500); lr02Leer(500);
    // comprobación: se vuelve a entrar y se lee lo que el módulo dice tener de verdad
    if (lr02EntrarAt()) {
      const String h = lr02At("AT+HELP", 1500);
      const long pot = lr02Num(h, "Power:"), fhz = lr02Num(h, "Frequency:"), niv = lr02Num(h, "LEVEL:");
      Serial.printf("# LR02 dice: potencia %ld dBm · frecuencia %ld Hz · nivel %ld\n", pot, fhz, niv);
      const long fk = fhz / 1000;
      ok = pot >= 0 && pot <= 10 && fhz > 0 && fk * 2 - AIRE_BW_KHZ >= 433050L * 2 && fk * 2 + AIRE_BW_KHZ <= 434790L * 2 && niv == LR02_NIVEL;
      lr02At("+++", 1500); delay(1500);   // salir del modo AT (el módulo se reinicia)
    }
  }
  Serial1.end(); pinMode(PIN_LR02_RX, INPUT); pinMode(PIN_LR02_TX, OUTPUT); digitalWrite(PIN_LR02_TX, HIGH);
  Serial.println(ok ? F("# LR02: COMPROBADO LEGAL (≤10 dBm, 434,4 MHz, SF7/125 kHz) → radio ENCENDIDA")
                    : F("# LR02: NO se ha podido confirmar que sea legal → radio APAGADA (la caja graba igual)"));
  return ok;
}

// ----------------------------------------------------------------- GPS
uint32_t pvtLib = 0;
void alPVT(UBX_NAV_PVT_data_t *p) {
  pvtLib++;
  gps.lat = p->lat; gps.lon = p->lon; gps.hMSL = p->hMSL; gps.gSpeed = p->gSpeed; gps.headMot = p->headMot;
  gps.velD = p->velD; gps.hAcc = p->hAcc; gps.sats = p->numSV; gps.fix = p->flags.bits.gnssFixOK ? p->fixType : 0;
  altRefGps.meter(gps.hMSL / 1000.0, gps.hAcc / 1000.0f, gps.fix);
  if (salud[US_GPS].estado == UE_NO) salud[US_GPS].detectado(millis());
  salud[US_GPS].bien(millis());   // llega una trama UBX válida: el GPS está conectado y responde (con o sin fijo)
}

// Plan B: si el GPS no acepta órdenes, se leen las frases NMEA que manda de fábrica (GGA y RMC).
// Da posición, altura, velocidad, rumbo, satélites y fijo; la velocidad vertical se saca de la altura.
bool gpsNmea = false, gpsEco = false;
uint32_t tCfgGps = 0, nmeaUltimaValida = 0, nmeaBinarios = 0;
static double nmeaGrados(const char *v, const char *hemi) {
  if (!*v) return NAN; const double x = atof(v); const int g = (int)(x / 100); double d = g + (x - g * 100) / 60.0;
  return (*hemi == 'S' || *hemi == 'W') ? -d : d;
}
void nmeaLinea(char *l) {
  if (gpsEco) Serial.println(l);
  char *ast = strchr(l, '*'); if (l[0] != '$' || !ast) return;
  uint8_t ck = 0; for (char *c = l + 1; c < ast; c++) ck ^= (uint8_t)*c;
  if (strtol(ast + 1, nullptr, 16) != ck) return; *ast = 0; nmeaUltimaValida = millis();
  char *f[20]; int n = 0; for (char *c = l; n < 20; ) { f[n++] = c; c = strchr(c, ','); if (!c) break; *c++ = 0; }
  const char *tipo = f[0] + 3;
  if (!strcmp(tipo, "GGA") && n >= 10) {
    const int q = atoi(f[6]); gps.sats = atoi(f[7]);
    const double la = nmeaGrados(f[2], f[3]), lo = nmeaGrados(f[4], f[5]);
    if (q > 0 && !isnan(la) && !isnan(lo)) {
      gps.lat = (int32_t)lround(la * 1e7); gps.lon = (int32_t)lround(lo * 1e7);
      const int32_t h = (int32_t)lround(atof(f[9]) * 1000); static int32_t hAnt = 0; static uint32_t tAnt = 0; const uint32_t t = millis();
      if (tAnt && t - tAnt < 3000 && t > tAnt) { const float vd = -(h - hAnt) * 1000.0f / (t - tAnt); gps.velD = (int32_t)(0.6f * gps.velD + 0.4f * vd); }
      hAnt = h; tAnt = t; gps.hMSL = h;
      gps.hAcc = (uint32_t)(atof(f[8]) * 2500);   // aproximado: HDOP × 2,5 m
      gps.fix = gps.sats >= 4 ? 3 : 2;
    } else gps.fix = 0;
    altRefGps.meter(gps.hMSL / 1000.0, gps.hAcc / 1000.0f, gps.fix);
    if (salud[US_GPS].estado == UE_NO) salud[US_GPS].detectado(millis());
    salud[US_GPS].bien(millis());
  } else if (!strcmp(tipo, "RMC") && n >= 9) {
    if (*f[2] == 'A') { gps.gSpeed = (int32_t)lround(atof(f[7]) * 514.444); if (*f[8]) gps.headMot = (int32_t)lround(atof(f[8]) * 1e5); }
  }
}
// El GPS puede estar mandando ya posiciones UBX (binarias) por su cuenta (los HGLRC vienen así para drones):
// también se leen aquí, sin la librería, por si la librería no se entiende con él.
uint32_t ubxPvt = 0, ubxOtros = 0;
void ubxNavPvt(const uint8_t *p) {
  int32_t lon, lat, hMSL, velD, gSpeed, headMot; uint32_t hAcc;
  memcpy(&lon, p + 24, 4); memcpy(&lat, p + 28, 4); memcpy(&hMSL, p + 36, 4); memcpy(&hAcc, p + 40, 4);
  memcpy(&velD, p + 56, 4); memcpy(&gSpeed, p + 60, 4); memcpy(&headMot, p + 64, 4);
  gps.lat = lat; gps.lon = lon; gps.hMSL = hMSL; gps.hAcc = hAcc; gps.velD = velD; gps.gSpeed = gSpeed; gps.headMot = headMot;
  gps.sats = p[23]; gps.fix = (p[21] & 1) ? p[20] : 0;
  altRefGps.meter(gps.hMSL / 1000.0, gps.hAcc / 1000.0f, gps.fix);
  if (salud[US_GPS].estado == UE_NO) salud[US_GPS].detectado(millis());
  salud[US_GPS].bien(millis());
}
bool ubxByte(uint8_t c) {   // devuelve true si el byte es parte de un mensaje UBX
  static uint8_t st = 0, cls = 0, id = 0, ca = 0, cb = 0, buf[100]; static uint16_t len = 0, i = 0;
  auto suma = [&](uint8_t x) { ca += x; cb += ca; };
  switch (st) {
    case 0: if (c == 0xB5) { st = 1; return true; } return false;
    case 1: st = (c == 0x62) ? 2 : 0; return true;
    case 2: cls = c; ca = cb = 0; suma(c); st = 3; return true;
    case 3: id = c; suma(c); st = 4; return true;
    case 4: len = c; suma(c); st = 5; return true;
    case 5: len |= (uint16_t)c << 8; suma(c); i = 0; st = (len == 0) ? 7 : (len <= sizeof buf ? 6 : 0); return true;
    case 6: buf[i++] = c; suma(c); if (i == len) st = 7; return true;
    case 7: st = (c == ca) ? 8 : 0; return true;
    default:
      st = 0;
      if (c == cb) { if (cls == 0x01 && id == 0x07 && len >= 92) { ubxNavPvt(buf); ubxPvt++; nmeaUltimaValida = millis(); } else ubxOtros++; }
      return true;
  }
}
const uint32_t NMEA_BAUDIOS[] = {115200, 9600, 38400, 57600, 230400}; uint8_t nmeaIdx = 0; uint32_t nmeaDesde = 0;
void nmeaEmpezar() {   // pasa al plan B: se deja de usar la librería y se leen las frases de texto
  gpsNmea = true; nmeaIdx = 0; nmeaDesde = millis(); nmeaUltimaValida = 0;
  if (!uartCompartida) Serial1.updateBaudRate(NMEA_BAUDIOS[0]);   // compartida: la velocidad la fija el LR02 (9600)
}
void nmeaLeer() {
  static char b[120]; static uint8_t n = 0; static uint32_t tEco = 0;
  while (Serial1.available()) {
    const char c = Serial1.read();
    if (ubxByte((uint8_t)c)) { n = 0; continue; }
    if (c == '\n' || c == '\r') { if (n) { b[n] = 0; nmeaLinea(b); } n = 0; }
    else if ((uint8_t)c < 32 || (uint8_t)c > 126) { nmeaBinarios++; n = 0; }
    else if (n < sizeof b - 1) b[n++] = c; else n = 0;
  }
  if (gpsEco && millis() - tEco > 1000) {
    tEco = millis();
    Serial.printf("# GPSRAW (%lu baudios, último segundo): %lu posiciones UBX, %lu otros mensajes UBX, %lu bytes sin formato\n",
                  (unsigned long)NMEA_BAUDIOS[nmeaIdx], (unsigned long)ubxPvt, (unsigned long)ubxOtros, (unsigned long)nmeaBinarios);
    ubxPvt = ubxOtros = nmeaBinarios = 0;
  }
  // si en 3 s no llega ninguna frase válida, se prueba otra velocidad
  const uint32_t ref = nmeaUltimaValida ? nmeaUltimaValida : nmeaDesde;
  if (!uartCompartida && millis() - ref > 3000) {
    nmeaIdx = (nmeaIdx + 1) % (sizeof NMEA_BAUDIOS / sizeof NMEA_BAUDIOS[0]); nmeaDesde = millis(); nmeaUltimaValida = 0;
    Serial1.updateBaudRate(NMEA_BAUDIOS[nmeaIdx]);
    Serial.printf("# GPS (plan B): no llega nada válido; pruebo a %lu baudios\n", (unsigned long)NMEA_BAUDIOS[nmeaIdx]);
  }
}
bool gpsConectar() {
  const uint32_t baudios[] = {GPS_BAUD, 38400, 9600};
  for (uint32_t b : baudios) {
    Serial1.end(); Serial1.setRxBufferSize(4096); Serial1.begin(b, SERIAL_8N1, PIN_GPS_RX, PIN_GPS_TX); delay(100);
    if (gnss.begin(Serial1)) {
      if (b != GPS_BAUD) { gnss.setSerialRate(GPS_BAUD); delay(100); Serial1.updateBaudRate(GPS_BAUD); delay(100); if (!gnss.begin(Serial1)) return false; }
      Serial.printf("# GPS: responde (UBX) a %lu baudios\n", (unsigned long)b); return true;
    }
  }
  return false;
}
void gpsConfigurar() {
  // Cada ajuste por separado: si el GPS rechaza uno, los demás se aplican igual y se dice cuál falló.
  // Las constelaciones se dejan como vienen de fábrica (el M10 ya usa GPS+Galileo+BeiDou+QZSS).
  bool ok = true;
  if (!gnss.setVal8(UBLOX_CFG_UART1OUTPROT_UBX, 1, VAL_LAYER_RAM_BBR)) { ok = false; Serial.println(F("# GPS: no acepta salida UBX")); }
  if (!gnss.setVal8(UBLOX_CFG_UART1OUTPROT_NMEA, 0, VAL_LAYER_RAM_BBR)) Serial.println(F("# GPS: no acepta quitar NMEA (no pasa nada)"));
  if (!gnss.setVal8(UBLOX_CFG_NAVSPG_DYNMODEL, DYN_MODEL_AIRBORNE2g, VAL_LAYER_RAM_BBR)) Serial.println(F("# GPS: no acepta el modo avión (sigue en modo normal)"));
  if (!gnss.setVal16(UBLOX_CFG_RATE_MEAS, uartCompartida ? 200 : 1000 / GPS_HZ, VAL_LAYER_RAM_BBR)) {   // compartida a 9600: 5 Hz
    Serial.println(F("# GPS: no acepta 10 Hz; pruebo 5 Hz"));
    if (!gnss.setVal16(UBLOX_CFG_RATE_MEAS, 200, VAL_LAYER_RAM_BBR)) { ok = false; Serial.println(F("# GPS: tampoco 5 Hz (sigue a 1 Hz)")); }
  }
  gnss.setVal16(UBLOX_CFG_RATE_NAV, 1, VAL_LAYER_RAM_BBR);
  const bool pvt = gnss.setAutoPVTcallbackPtr(&alPVT);
  tCfgGps = millis();
  if (!pvt) nmeaEmpezar(); else gpsNmea = false;
  if (gpsNmea) Serial.println(F("# GPS: no acepta órdenes → plan B: leo directamente lo que manda (NMEA o UBX; escribe GPSRAW para verlo)"));
  else Serial.println(ok ? F("# GPS: configurado") : F("# GPS: configurado a medias (funciona igual, ver avisos)"));
}

// ----------------------------------------------------------------- IMU BMI160
bool imuIniciar() {
  if (!imuDir || i2cId(imuDir, 0x00) != 0xD1) return false;
  i2cEsc(imuDir, 0x7E, 0x11); delay(5); i2cEsc(imuDir, 0x7E, 0x15); delay(80);   // acelerómetro y giróscopo en modo normal
  i2cEsc(imuDir, 0x40, 0x28); i2cEsc(imuDir, 0x41, 0x08);                         // acel. 100 Hz, ±8 g
  i2cEsc(imuDir, 0x42, 0x28); i2cEsc(imuDir, 0x43, 0x01);                         // giróscopo 100 Hz, ±1000 °/s
  // sesgo del giróscopo: media de 1 s con la caja quieta (al encender)
  float s[3] = {0, 0, 0}; int n = 0; uint8_t b[6];
  for (int i = 0; i < 100; i++) { if (i2cLeer(imuDir, 0x0C, b, 6)) { for (int k = 0; k < 3; k++) s[k] += (int16_t)(b[2 * k] | b[2 * k + 1] << 8) / 32.8f; n++; } delay(10); }
  if (n > 50) for (int k = 0; k < 3; k++) gyrBias[k] = s[k] / n;
  imuIniciada = true; return true;
}
void imuLeer(float dt) {
  uint8_t b[12];
  if (!i2cLeer(imuDir, 0x0C, b, 12)) { salud[US_IMU].mal(); return; }
  float g[3], a[3];
  for (int k = 0; k < 3; k++) { g[k] = (int16_t)(b[2 * k] | b[2 * k + 1] << 8) / 32.8f - gyrBias[k]; a[k] = (int16_t)(b[6 + 2 * k] | b[7 + 2 * k] << 8) / 4096.0f; }
  const float gx = EJE_X(g), gy = EJE_Y(g), axg = EJE_X(a), ayg = EJE_Y(a), azg = EJE_Z(a);
  // filtro complementario (τ ≈ 2 s): el giróscopo a corto plazo, la gravedad a largo plazo
  const float pA = atan2f(axg, sqrtf(ayg * ayg + azg * azg)) * 57.2958f, rA = atan2f(ayg, azg) * 57.2958f, al = 2.0f / (2.0f + dt);
  pitch = al * (pitch + gy * dt) + (1 - al) * pA; roll = al * (roll + gx * dt) + (1 - al) * rA;
  nz = azg; ax = axg * 9.80665f;
  salud[US_IMU].bien(millis());
}

// ----------------------------------------------------------------- barómetro BMP280 (fórmulas de Bosch)
bool bmpIniciar() {
  if (!bmpDir) return false; const uint8_t id = i2cId(bmpDir, 0xD0); if (id != 0x58 && id != 0x60) return false;
  uint8_t c[24]; if (!i2cLeer(bmpDir, 0x88, c, 24)) return false;
  auto u = [&](int i) { return (uint16_t)(c[i] | c[i + 1] << 8); };
  bc.T1 = u(0); bc.T2 = (int16_t)u(2); bc.T3 = (int16_t)u(4); bc.P1 = u(6); bc.P2 = (int16_t)u(8); bc.P3 = (int16_t)u(10); bc.P4 = (int16_t)u(12);
  bc.P5 = (int16_t)u(14); bc.P6 = (int16_t)u(16); bc.P7 = (int16_t)u(18); bc.P8 = (int16_t)u(20); bc.P9 = (int16_t)u(22);
  i2cEsc(bmpDir, 0xF5, 0x10); i2cEsc(bmpDir, 0xF4, 0x57);   // filtro ×16; T ×2, P ×16, modo normal
  p0 = 0; nP0 = 0; return true;
}
void bmpLeer(float dt) {
  uint8_t b[6]; if (!i2cLeer(bmpDir, 0xF7, b, 6)) { salud[US_BARO].mal(); return; }
  const int32_t aP = (int32_t)b[0] << 12 | b[1] << 4 | b[2] >> 4, aT = (int32_t)b[3] << 12 | b[4] << 4 | b[5] >> 4;
  const double v1 = (aT / 16384.0 - bc.T1 / 1024.0) * bc.T2, v2 = pow(aT / 131072.0 - bc.T1 / 8192.0, 2) * bc.T3, tf = v1 + v2;
  double q1 = tf / 2.0 - 64000.0, q2 = q1 * q1 * bc.P6 / 32768.0; q2 += q1 * bc.P5 * 2.0; q2 = q2 / 4.0 + bc.P4 * 65536.0;
  q1 = (bc.P3 * q1 * q1 / 524288.0 + bc.P2 * q1) / 524288.0; q1 = (1.0 + q1 / 32768.0) * bc.P1;
  if (q1 == 0) { salud[US_BARO].mal(); return; }
  double p = 1048576.0 - aP; p = (p - q2 / 4096.0) * 6250.0 / q1; q1 = bc.P9 * p * p / 2147483648.0; q2 = p * bc.P8 / 32768.0; p += (q1 + q2 + bc.P7) / 16.0;
  if (p < 30000 || p > 110000) { salud[US_BARO].mal(); return; }
  if (nP0 < 50) { p0 = (p0 * nP0 + p) / (nP0 + 1); nP0++; }   // presión de arranque (QFE de la caja): 1 s de media
  const double h = ucagAlturaBaro(p, p0), hPrev = altBaro;
  altBaro += 0.3 * (h - altBaro);                                // filtro de la altura y su derivada
  vzBaro += 0.1 * ((altBaro - hPrev) / dt - vzBaro);
  salud[US_BARO].bien(millis());
}

// ----------------------------------------------------------------- brújula
void magIniciar() {
  if (magTipo == MAG_QMC5883L) { i2cEsc(0x0D, 0x0B, 0x01); i2cEsc(0x0D, 0x09, 0x1D); }
  else if (magTipo == MAG_HMC5883L) { i2cEsc(0x1E, 0x00, 0x78); i2cEsc(0x1E, 0x01, 0x20); i2cEsc(0x1E, 0x02, 0x00); }
  else if (magTipo == MAG_QMC5883P) { i2cEsc(0x2C, 0x29, 0x06); i2cEsc(0x2C, 0x0B, 0x08); i2cEsc(0x2C, 0x0A, 0xCD); } // comprobar con su hoja
}
bool magLeer(float m[3]) {
  uint8_t b[6]; int16_t x, y, z;
  switch (magTipo) {
    case MAG_QMC5883L: if (!i2cLeer(magDir, 0x00, b, 6)) return false; x = b[0] | b[1] << 8; y = b[2] | b[3] << 8; z = b[4] | b[5] << 8; break;
    case MAG_HMC5883L: if (!i2cLeer(magDir, 0x03, b, 6)) return false; x = b[0] << 8 | b[1]; z = b[2] << 8 | b[3]; y = b[4] << 8 | b[5]; break;
    case MAG_QMC5883P: if (!i2cLeer(magDir, 0x01, b, 6)) return false; x = b[0] | b[1] << 8; y = b[2] | b[3] << 8; z = b[4] | b[5] << 8; break;
    default: return false;
  }
  const float r[3] = {(float)x, (float)y, (float)z}; m[0] = EJE_X(r); m[1] = EJE_Y(r); m[2] = EJE_Z(r);
  return !(x == 0 && y == 0 && z == 0);
}
void magCargarCal() {
  prefs.begin("ucag", true); magCal = prefs.getBool("cal", false);
  if (magCal) for (int i = 0; i < 3; i++) { magOff[i] = prefs.getFloat(("o" + String(i)).c_str(), 0); magEsc[i] = prefs.getFloat(("e" + String(i)).c_str(), 1); }
  prefs.end();
}
void magEmpezarCal() { calMag.empezar(); calibrando = true; calFin = millis() + 30000; Serial.println(F("# CALIBRANDO brújula 30 s: gira el avión despacio en TODAS direcciones")); }
void magTerminarCal() {
  calibrando = false; float o[3], e[3];
  if (!calMag.resultado(o, e)) { Serial.println(F("# Calibración NO válida (no se giró lo bastante). Repite con CAL.")); return; }
  memcpy(magOff, o, sizeof o); memcpy(magEsc, e, sizeof e); magCal = true;
  prefs.begin("ucag", false); prefs.putBool("cal", true); for (int i = 0; i < 3; i++) { prefs.putFloat(("o" + String(i)).c_str(), o[i]); prefs.putFloat(("e" + String(i)).c_str(), e[i]); } prefs.end();
  Serial.printf("# Calibración guardada: offset %.0f %.0f %.0f · escala %.3f %.3f %.3f\n", o[0], o[1], o[2], e[0], e[1], e[2]);
}
void magActualizar() {
  float m[3]; if (!magLeer(m)) { salud[US_MAG].mal(); return; }
  if (calibrando) { calMag.meter(m); if ((int32_t)(millis() - calFin) >= 0) magTerminarCal(); }
  float c[3]; for (int i = 0; i < 3; i++) c[i] = (m[i] - magOff[i]) * magEsc[i];
  // con IMU se compensa la inclinación; sin ella solo vale con el avión casi nivelado
  rumbo = salud[US_IMU].vale() ? ucagRumbo(c, DECLINACION_DEG, pitch, roll) : ucagRumbo(c, DECLINACION_DEG);
  salud[US_MAG].bien(millis());
}

// ----------------------------------------------------------------- INA219 (sin calibración: tensión de shunt y de bus)
void inaLeer(float dt) {
  uint8_t b[2], c[2];
  if (!i2cLeer(inaDir, 0x01, b, 2) || !i2cLeer(inaDir, 0x02, c, 2)) { salud[US_INA].mal(); return; }
  const int16_t sh = (int16_t)(b[0] << 8 | b[1]); const uint16_t bus = (uint16_t)(c[0] << 8 | c[1]);
  ibat = sh * 10e-6f / SHUNT_OHM; vbat = (bus >> 3) * 0.004f + sh * 10e-6f; mah += ibat * dt / 3.6;
  salud[US_INA].bien(millis());
}

// ----------------------------------------------------------------- detección al arrancar (y reintentos)
void detectarI2C() {
  Serial.print(F("# I2C:")); for (uint8_t a = 1; a < 127; a++) if (i2cHay(a)) Serial.printf(" 0x%02X", a); Serial.println();
  const uint32_t t = millis();
  for (uint8_t d : {0x68, 0x69}) if (!imuDir && i2cHay(d) && i2cId(d, 0x00) == 0xD1) imuDir = d;
  if (imuDir && imuIniciar()) salud[US_IMU].detectado(t, imuDir);
  for (uint8_t d : {0x76, 0x77}) if (!bmpDir && i2cHay(d)) { const uint8_t id = i2cId(d, 0xD0); if (id == 0x58 || id == 0x60) bmpDir = d; }
  if (bmpDir && bmpIniciar()) salud[US_BARO].detectado(t, bmpDir);
  if (i2cHay(0x0D)) { magTipo = MAG_QMC5883L; magDir = 0x0D; } else if (i2cHay(0x1E)) { magTipo = MAG_HMC5883L; magDir = 0x1E; } else if (i2cHay(0x2C)) { magTipo = MAG_QMC5883P; magDir = 0x2C; }
  if (magTipo != MAG_NADA) { magIniciar(); salud[US_MAG].detectado(t, magDir); }
  for (uint8_t d = 0x40; d <= 0x4F && !inaDir; d++) if (i2cHay(d)) { uint8_t b[2]; if (i2cLeer(d, 0x00, b, 2) && (b[0] << 8 | b[1]) != 0xFFFF) inaDir = d; }
  if (inaDir) salud[US_INA].detectado(t, inaDir);
  salud[US_IMU].plazoMs = 500; salud[US_BARO].plazoMs = 1000; salud[US_MAG].plazoMs = 1000; salud[US_INA].plazoMs = 1000; salud[US_GPS].plazoMs = 3000;
}
void reintentar(int k) {   // el sensor falló: se reinicia (y si responde, vuelve a OK con la siguiente lectura buena)
  Serial.printf("# Reintentando %s\n", UCAG_SENS_NOMBRE[k]);
  if (k == US_IMU) imuIniciar(); else if (k == US_BARO) bmpIniciar(); else if (k == US_MAG) magIniciar();
  else if (k == US_GPS) { if (uartCompartida) { /* sin órdenes al GPS: saldrían por la radio */ } else if (gpsNmea) nmeaEmpezar(); else if (gpsConectar()) gpsConfigurar(); }
  else if (k == US_SD && PIN_SD_CS >= 0) { SD.end(); if (SD.begin(PIN_SD_CS)) salud[US_SD].bien(millis()); }
}

// ----------------------------------------------------------------- paquetes
UcagDatos datosActuales() {
  UcagDatos d; d.seq = seq; d.t_ms = millis();
  if (salud[US_GPS].vale() && gps.fix >= 2) {
    d.lat_e7 = gps.lat; d.lon_e7 = gps.lon; d.poner(UC_POS);
    if (altRefGps.fijada) { d.alt_gps_dm = (int16_t)constrain(lround((gps.hMSL / 1000.0 - altRefGps.ref) * 10), -32767, 32767); d.poner(UC_ALT_GPS); }
    d.gs_cms = (uint16_t)constrain(gps.gSpeed / 10, 0, 65534); d.poner(UC_GS);
    if (gps.gSpeed > 500) { d.crs_cdeg = (uint16_t)((gps.headMot / 1000) % 36000); d.poner(UC_CRS); }
    d.vz_gps_cms = (int16_t)constrain(-gps.velD / 10, -32767, 32767); d.poner(UC_VZ_GPS);
  }
  if (salud[US_GPS].vale()) { d.hacc_dm = gps.hAcc / 100 < 255 ? gps.hAcc / 100 : 255; d.fix = gps.fix; d.sats = gps.sats; d.poner(UC_GPS_Q); }
  if (salud[US_MAG].vale() && !isnan(rumbo)) { d.hdg_ddeg = (uint16_t)lroundf(rumbo * 10) % 3600; d.poner(UC_HDG); }
  if (salud[US_PILAS].vale()) { d.vpil_mv = (uint16_t)(analogReadMilliVolts(PIN_VPIL) * DIVISOR_VPIL); d.poner(UC_VPIL); }
  if (salud[US_BARO].vale() && nP0 >= 50) { d.alt_baro_dm = (int16_t)lround(altBaro * 10); d.vz_baro_cms = (int16_t)lround(vzBaro * 100); d.poner(UC_ALT_BARO); d.poner(UC_VZ_BARO); }
  if (salud[US_IMU].vale()) { d.pitch_cdeg = (int16_t)lroundf(pitch * 100); d.roll_cdeg = (int16_t)lroundf(roll * 100); d.nz_milli = (int16_t)lroundf(nz * 1000); d.ax_cms2 = (int16_t)lroundf(ax * 100); d.poner(UC_ACT); d.poner(UC_ACEL); }
  if (salud[US_INA].vale()) { d.vbat_mv = (uint16_t)(vbat * 1000); d.ibat_ca = (int16_t)lroundf(ibat * 100); d.mah = (uint16_t)min(65535.0, mah); d.poner(UC_VBAT); d.poner(UC_IBAT); }
  return d;
}
UcagEstadoCaja estadoActual() {
  UcagEstadoCaja e; e.seq = seqEstado++; e.t_ms = millis(); e.fix = gps.fix; e.sats = gps.sats;
  e.vpil_mv = salud[US_PILAS].vale() ? (uint16_t)(analogReadMilliVolts(PIN_VPIL) * DIVISOR_VPIL) : 0xFFFF;
  for (int i = 0; i < UCAG_NSENS; i++) e.s[i] = salud[i].paraEstado(millis());
  return e;
}
double toaTrama(size_t n) { return ucagToaMs((int)n + BYTES_EXTRA_LR02, AIRE_SF, AIRE_BW_KHZ, AIRE_CR); }
// Intervalo entre tramas de datos: el pedido (TX_HZ) o más largo si la trama (según los sensores que haya) no cabe.
uint32_t intervaloDatos(size_t n) { const uint32_t pedido = 1000 / TX_HZ, minimo = (uint32_t)ceil(toaTrama(n) / CICLO_DATOS); return max(pedido, minimo); }

// ----------------------------------------------------------------- grabación a bordo (tramas completas, con CRC)
void logAbrir() {
  if (!LittleFS.begin(true)) { Serial.println(F("# AVISO: no se pudo montar LittleFS")); logOn = false; return; }
  logF = LittleFS.open(ARCHIVO_LOG, FILE_APPEND);
  if (salud[US_SD].vale()) { SD.mkdir("/UCAAIR"); for (int i = 1; i < 1000; i++) { char n[32]; snprintf(n, sizeof n, "/UCAAIR/CAJA_%03d.BIN", i); if (!SD.exists(n)) { sdF = SD.open(n, FILE_WRITE); break; } } }
}
void logTrama(const uint8_t *t, size_t n) {
  if (!logOn) return;
  if (logF && LittleFS.totalBytes() - LittleFS.usedBytes() > 16384) logF.write(t, n);
  if (sdF) { if (sdF.write(t, n) != n) salud[US_SD].mal(); else salud[US_SD].bien(millis()); }
  grabados++;
  if (millis() - ultimoFlush > 2000) { if (logF) logF.flush(); if (sdF) sdF.flush(); ultimoFlush = millis(); }
}
void logVolcar() {
  if (logF) logF.flush();
  File f = LittleFS.open(ARCHIVO_LOG, FILE_READ); Serial.println(F("#UCAG-DUMP-INICIO"));
  UcagLector L; UcagDatos d; UcagEstadoCaja e; char linea[300]; uint32_t k = 0;
  while (f && f.available()) { const int r = L.meter((uint8_t)f.read(), d, e); if (r == 1) ucagLineaTLM(d, linea, sizeof linea); if (r == 2) ucagLineaSEN(e, linea, sizeof linea); if (r) { Serial.println(linea); if (++k % 200 == 0) delay(1); } }
  if (f) f.close(); Serial.printf("#UCAG-DUMP-FIN %lu\n", (unsigned long)k);
}
void logBorrar() { if (logF) logF.close(); LittleFS.remove(ARCHIVO_LOG); logF = LittleFS.open(ARCHIVO_LOG, FILE_APPEND); grabados = 0; Serial.println(F("# Grabación borrada")); }

// ----------------------------------------------------------------- órdenes por USB
void info() {
  char linea[300]; UcagEstadoCaja e = estadoActual(); ucagLineaSEN(e, linea, sizeof linea); Serial.println(linea);
  uint8_t t[UCAG_MAX_TRAMA]; const size_t n = ucagEmpaquetarDatos(datosActuales(), t, sizeof t);
  Serial.printf("# Trama de datos: %u B (con los sensores que hay), %.1f ms en el aire, una cada %lu ms; enviadas %lu, saltadas %lu\n", (unsigned)n, toaTrama(n), (unsigned long)intervaloDatos(n), (unsigned long)enviadas, (unsigned long)saltadas);
  Serial.printf("# GPS: fijo %u, %u satélites, hAcc %.1f m · brújula %s · grabación %s (%lu)\n", gps.fix, gps.sats, gps.hAcc / 1000.0, magTipo == MAG_NADA ? "no hay" : magCal ? "calibrada" : "SIN calibrar", logOn ? "ON" : "OFF", (unsigned long)grabados);
}
void orden(String s) {
  s.trim(); String u = s; u.toUpperCase();
  if (u == "AYUDA" || u == "?") Serial.println(F("# INFO · DUMP · BORRAR · LOG ON|OFF · RADIO ON|OFF · CAL · ALT0 · GPSRAW · LR02 <texto>"));
  else if (u == "INFO") info(); else if (u == "DUMP") logVolcar(); else if (u == "BORRAR") logBorrar();
  else if (u == "LOG ON") logOn = true; else if (u == "LOG OFF") logOn = false;
  else if (u == "RADIO ON") { if (lr02Legal) radioOn = true; else Serial.println(F("# Radio bloqueada: el LR02 no está comprobado legal (reinicia la caja)")); }
  else if (u == "RADIO OFF") radioOn = false;
  else if (u == "CAL") magEmpezarCal();
  else if (u == "GPSRAW") { gpsEco = !gpsEco; if (gpsEco && !gpsNmea) nmeaEmpezar(); Serial.println(gpsEco ? F("# GPSRAW: muestro lo que manda el GPS (otra vez GPSRAW para parar)") : F("# GPSRAW: parado")); }
  else if (u == "ALT0") { altRefGps = UcagAltRef(GPS_HZ * 5, 5.0f); p0 = 0; nP0 = 0; Serial.println(F("# Altura de arranque: se vuelve a medir")); }
  else if (u.startsWith("LR02 ")) { radioOn = false; lr02Legal = false; /* tras tocarlo a mano hay que reiniciar para volver a comprobarlo */ String t = s.substring(5); if (t != "+++") t += "\r\n"; lr02Escribir((const uint8_t *)t.c_str(), t.length()); Serial.println(F("# (radio bloqueada hasta reiniciar la caja: así se vuelve a comprobar que es legal)")); }
  else if (u.length()) Serial.println(F("# Orden desconocida: AYUDA"));
}

// ----------------------------------------------------------------- arranque y bucle
void setup() {
  Serial.begin(115200); delay(1500);
  WiFi.mode(WIFI_OFF); btStop();   // (sin bajar la CPU a 80 MHz: sospechoso de estropear la recepción por USB)
  if (PIN_LED >= 0) pinMode(PIN_LED, OUTPUT); led(true);
  if (PIN_BOTON >= 0) pinMode(PIN_BOTON, INPUT_PULLUP);
  if (PIN_LR02_AUX >= 0) pinMode(PIN_LR02_AUX, INPUT);
#if PLACA_CON_PUENTE_USB
  pinMode(PIN_LR02_TX, OUTPUT); digitalWrite(PIN_LR02_TX, HIGH);
#else
  LR02.begin(LR02_BAUD, SERIAL_8N1, PIN_LR02_RX, PIN_LR02_TX);
#endif
  Serial.println(F("# UCA&Air · caja del avión 2.0: detecto los sensores…"));
#if PLACA_CON_PUENTE_USB
  lr02Legal = lr02ConfigurarLegal(); radioOn = lr02Legal;
#else
  radioOn = lr02Legal = false; Serial.println(F("# LR02: placa sin puente USB: comprobación no implementada → radio APAGADA"));
#endif
  Wire.begin(PIN_SDA, PIN_SCL, 400000); detectarI2C(); magCargarCal();
  if (gpsConectar()) gpsConfigurar();
  else {   // no contesta a órdenes: se escucha igual (solo hace falta el cable GPS TX → IO5)
    Serial1.end(); Serial1.setRxBufferSize(4096); Serial1.begin(115200, SERIAL_8N1, PIN_GPS_RX, PIN_GPS_TX); nmeaEmpezar();
    Serial.println(F("# GPS: no contesta a órdenes → plan B: escucho lo que mande (NMEA o UBX) probando velocidades; GPSRAW para verlo"));
  }
  if (uartCompartida) {
    // El GPS pasa a 9600 (la velocidad del LR02) y la UART1 queda: entrada IO5 ← GPS, salida IO4 → LR02.
    if (salud[US_GPS].estado != UE_NO || tCfgGps) { gnss.setSerialRate(LR02_BAUD); delay(150); }
    Serial1.end(); Serial1.setRxBufferSize(4096); Serial1.begin(LR02_BAUD, SERIAL_8N1, PIN_GPS_RX, PIN_LR02_TX); delay(50);
    while (Serial1.available()) Serial1.read();
    Serial.println(F("# UART1 compartida: GPS → IO5 y LR02 ← IO4, las dos a 9600 baudios (GPS a 5 Hz)"));
  }
  if (PIN_SD_CS >= 0 && SD.begin(PIN_SD_CS)) salud[US_SD].detectado(millis());
  salud[US_SD].plazoMs = 0xFFFFFFFF;   // la SD solo falla si falla una escritura
  if (PIN_VPIL >= 0) { analogSetPinAttenuation(PIN_VPIL, ADC_11db); if (analogReadMilliVolts(PIN_VPIL) * DIVISOR_VPIL > 500) { salud[US_PILAS].detectado(millis()); salud[US_PILAS].plazoMs = 0xFFFFFFFF; } }
  logAbrir();
  gpsEco = true;   // diagnóstico automático los primeros 30 s (no hace falta escribir nada)
  Serial.println(F("# Diagnóstico GPS automático durante 30 s: cada segundo digo qué llega del GPS"));
  for (int i = 0; i < UCAG_NSENS; i++) estadoAnterior[i] = salud[i].estado;
  char linea[300]; UcagEstadoCaja e = estadoActual(); ucagLineaSEN(e, linea, sizeof linea); Serial.println(linea);
  led(false);
}

void loop() {
  static uint32_t tTx = 0, tEst = 0, tLog = 0, tMag = 0, tImu = 0, tBaro = 0, tIna = 0, tLed = 0, botonDesde = 0; static bool hecho = false; static String linea;
  const uint32_t ahora = millis();
  if (gpsNmea) nmeaLeer(); else { gnss.checkUblox(); gnss.checkCallbacks(); }
  if (salud[US_IMU].estado != UE_NO && ahora - tImu >= 1000 / IMU_HZ) { imuLeer((ahora - tImu) / 1000.0f); tImu = ahora; }
  if (salud[US_BARO].estado != UE_NO && ahora - tBaro >= 40) { bmpLeer((ahora - tBaro) / 1000.0f); tBaro = ahora; }
  if (magTipo != MAG_NADA && ahora - tMag >= 20) { tMag = ahora; magActualizar(); }
  if (salud[US_INA].estado != UE_NO && ahora - tIna >= 100) { inaLeer((ahora - tIna) / 1000.0f); tIna = ahora; }
  if (salud[US_PILAS].estado != UE_NO) salud[US_PILAS].bien(ahora);
  // salud: si un sensor deja de responder se marca con fallos y se reintenta cada 5 s (los demás siguen)
  bool cambio = false;
  for (int i = 0; i < UCAG_NSENS; i++) { if (salud[i].revisar(ahora)) reintentar(i); if (salud[i].estado != estadoAnterior[i]) { cambio = true; estadoAnterior[i] = salud[i].estado; } }
  static uint32_t tGpsR = 0;   // GPS no detectado: se vuelve a buscar cada 30 s (por si se enchufa tarde; bloquea ~0,5 s)
  if (!gpsNmea && salud[US_GPS].estado == UE_NO && tCfgGps && ahora - tCfgGps > 4000) {
    Serial.println(F("# GPS: responde pero no manda posiciones UBX → plan B: leo directamente lo que manda (NMEA o UBX; escribe GPSRAW para verlo)")); nmeaEmpezar();
  }
  if (!uartCompartida && !gpsNmea && !tCfgGps && salud[US_GPS].estado == UE_NO && ahora - tGpsR > 30000) { tGpsR = ahora; if (gpsConectar()) gpsConfigurar(); }

  uint8_t t[UCAG_MAX_TRAMA];
  // ESTADO: cada 5 s y en cuanto cambia algún sensor
  if (cambio || ahora - tEst >= 5000) {
    tEst = ahora; const size_t n = ucagEmpaquetarEstado(estadoActual(), t, sizeof t);
    if (radioOn && lr02Libre() && ciclo.puedo(ahora, toaTrama(n))) lr02Escribir(t, n);
    logTrama(t, n);
    if (cambio) { char l[300]; UcagEstadoCaja e = estadoActual(); ucagLineaSEN(e, l, sizeof l); Serial.println(l); }
  }
  // DATOS: con los campos de los sensores que funcionan
  UcagDatos d = datosActuales(); const size_t nd = ucagEmpaquetarDatos(d, t, sizeof t);
  if (ahora - tTx >= intervaloDatos(nd)) {
    tTx = ahora;
    if (radioOn && lr02Libre() && ciclo.puedo(ahora, toaTrama(nd))) { lr02Escribir(t, nd); enviadas++; } else if (radioOn) saltadas++;
    seq++;
  }
  if (ahora - tLog >= 1000 / LOG_HZ) { tLog = ahora; d.seq = seq; d.t_ms = ahora; const size_t n = ucagEmpaquetarDatos(d, t, sizeof t); logTrama(t, n); }

  // LED: rápido sin fijo GPS; lento con todo bien; fijo calibrando; doble destello si algún sensor falla
  bool falla = false; for (int i = 0; i < UCAG_NSENS; i++) falla |= salud[i].estado == UE_FALLO;
  const uint32_t periodo = calibrando ? 0 : falla ? 150 : (salud[US_GPS].vale() && gps.fix >= 3) ? 1000 : 300;
  if (periodo == 0) led(true); else if (ahora - tLed >= periodo) { tLed = ahora; static bool e = false; e = !e; led(e); }
  if (PIN_BOTON >= 0) {
    if (digitalRead(PIN_BOTON) == LOW) { if (!botonDesde) botonDesde = ahora; else if (ahora - botonDesde > 2000 && !calibrando && !hecho) { magEmpezarCal(); hecho = true; } }
    else { botonDesde = 0; hecho = false; }
  }
  static uint32_t tRes = 0;   // resumen del GPS cada 10 s, sin tener que escribir nada
  if (ahora - tRes >= 10000) { tRes = ahora; Serial.printf("# GPS: %s · fijo %u · %u satélites · lat %.6f lon %.6f · alt %.1f m\n", salud[US_GPS].estado == UE_NO ? "SIN DATOS" : (gpsNmea ? "leyendo directo" : "librería UBX"), gps.fix, gps.sats, gps.lat / 1e7, gps.lon / 1e7, gps.hMSL / 1000.0); }
  static uint32_t tPvt = 0;   // en modo librería, el diagnóstico cuenta las posiciones que llegan por segundo
  if (gpsEco && !gpsNmea && ahora - tPvt >= 1000) { tPvt = ahora; Serial.printf("# GPS (librería UBX): %lu posiciones en el último segundo\n", (unsigned long)pvtLib); pvtLib = 0; }
  static bool ecoAuto = true; if (ecoAuto && ahora > 40000) { ecoAuto = false; gpsEco = false; Serial.println(F("# Fin del diagnóstico GPS automático (GPSRAW lo vuelve a activar)")); }
  static uint32_t tUltUsb = 0;
  while (Serial.available()) {
    const char ch = Serial.read(); tUltUsb = ahora;
    Serial.printf("# (USB: '%c' = 0x%02X)\n", (ch >= 32 && ch < 127) ? ch : '?', (uint8_t)ch);
    if (ch == '\n' || ch == '\r') { if (linea.length()) orden(linea); linea = ""; } else if (linea.length() < 120) linea += ch;
  }
  if (linea.length() && ahora - tUltUsb > 500) { orden(linea); linea = ""; }   // por si el monitor no manda fin de línea
#if !PLACA_CON_PUENTE_USB
  while (LR02.available()) Serial.write(LR02.read());
#endif
}
