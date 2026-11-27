// UCA&Air · ESTACIÓN DE TIERRA: segundo ESP32-C3 (placa ESPC3-12 V1.0, con chip USB) + segundo LR02.
// Recibe las tramas del avión por radio y las pasa al portátil por USB como líneas $TLM (datos) y $SEN (sensores).
// El asistente del portátil (UCAAir Telemetria) detecta solo este formato.
//
// Montaje (igual que en el avión):  LR02 VCC→5V · GND→GND · TXD→IO1 · RXD→IO4 · M0/M1/AUX sin conectar · ANTENA PUESTA
// Arduino: placa «ESP32C3 Dev Module», USB CDC On Boot: Disabled, Flash Mode: DIO. Monitor a 115200.
//
// Al arrancar configura el LR02 igual que el del avión (10 dBm, 434,4 MHz, SF7/125 kHz) y lo COMPRUEBA.
// En tierra el LR02 solo escucha: este programa no le manda datos para emitir.

#include <Arduino.h>
#include <WiFi.h>
#include "ucag.h"

#define PIN_LR02_RX   1      // IO1 ← TXD del LR02
#define PIN_LR02_TX   4      // IO4 → RXD del LR02
#define LR02_BAUD     9600
#define LR02_POTENCIA_DBM 10 // máximo legal en 433 MHz
#define LR02_CANAL    1      // 434,4 MHz (igual que el avión)
#define LR02_NIVEL    5      // SF7 / 125 kHz (igual que el avión)
#define AIRE_BW_KHZ   125
#define PIN_LED       8
#define LED_ACTIVO_BAJO 1

#define LR02_F_KHZ (433000L + 1400L * LR02_CANAL)
static_assert(LR02_POTENCIA_DBM >= 0 && LR02_POTENCIA_DBM <= 10, "Potencia ilegal: maximo 10 dBm");
static_assert(LR02_F_KHZ * 2 - AIRE_BW_KHZ >= 433050L * 2 && LR02_F_KHZ * 2 + AIRE_BW_KHZ <= 434790L * 2, "Canal fuera de banda");

HardwareSerial &LR02 = Serial1;
UcagLector lector;
bool lr02Ok = false;
uint32_t ultimaBuena = 0;

void led(bool on) { digitalWrite(PIN_LED, (on ^ LED_ACTIVO_BAJO) ? HIGH : LOW); }

// ---------------------------------------------------------------- configuración del LR02 (igual que en el avión)
String lr02Leer(uint32_t ms) { String r; uint32_t t0 = millis(), ult = millis(); while (millis() - t0 < ms) { while (LR02.available()) { r += (char)LR02.read(); ult = millis(); } if (r.length() && millis() - ult > 150) break; delay(2); } return r; }
String lr02At(const char *cmd, uint32_t ms = 800, bool fin = true) {
  while (LR02.available()) LR02.read();
  LR02.print(cmd); if (fin) LR02.print("\r\n");
  String r = lr02Leer(ms); String v = r; v.replace("\r", " "); v.replace("\n", " ");
  Serial.printf("#   LR02 < %s  > %s\n", cmd, v.c_str()); return r;
}
bool lr02EntrarAt() {
  for (int i = 0; i < 4; i++) {
    String r = lr02At("+++", 1200, i >= 2);
    if (r.indexOf("Entry") >= 0) return true;
    if (r.indexOf("Exit") >= 0 || r.indexOf("Pow") >= 0) delay(2000);
  }
  return false;
}
long lr02Num(const String &r, const char *clave) { int i = r.indexOf(clave); if (i < 0) return -1; i += strlen(clave); while (i < (int)r.length() && !isDigit(r[i])) i++; long v = 0; bool hay = false; while (i < (int)r.length() && isDigit(r[i])) { v = v * 10 + (r[i] - '0'); i++; hay = true; } return hay ? v : -1; }
bool lr02Configurar() {
  Serial.println(F("# LR02: configurando igual que el avión…"));
  delay(500); lr02Leer(300);
  if (!lr02EntrarAt()) { Serial.println(F("# LR02: no contesta a +++ (¿TXD→IO1, RXD→IO4, 5V, GND?)")); return false; }
  char c[24];
  snprintf(c, sizeof c, "AT+POWE%d", LR02_POTENCIA_DBM); lr02At(c);
  snprintf(c, sizeof c, "AT+CHANNEL%02X", LR02_CANAL); lr02At(c);
  snprintf(c, sizeof c, "AT+LEVEL%d", LR02_NIVEL); lr02At(c);
  lr02At("AT+MODE0");
  lr02At("AT+RESET", 1500); delay(1500); lr02Leer(500);
  bool ok = false;
  if (lr02EntrarAt()) {
    const String h = lr02At("AT+HELP", 1500);
    const long pot = lr02Num(h, "Power:"), fhz = lr02Num(h, "Frequency:"), niv = lr02Num(h, "LEVEL:");
    Serial.printf("# LR02 dice: potencia %ld dBm · frecuencia %ld Hz · nivel %ld\n", pot, fhz, niv);
    const long fk = fhz / 1000;
    ok = pot >= 0 && pot <= 10 && fhz > 0 && fk * 2 - AIRE_BW_KHZ >= 433050L * 2 && fk * 2 + AIRE_BW_KHZ <= 434790L * 2 && niv == LR02_NIVEL;
    lr02At("+++", 1500); delay(1500);   // salir del modo AT: vuelve a escuchar
  }
  Serial.println(ok ? F("# LR02: COMPROBADO (igual que el avión) → escuchando")
                    : F("# LR02: NO se ha podido comprobar → escucho igual, pero puede que no coincida con el avión"));
  return ok;
}

// ---------------------------------------------------------------- arranque y bucle
void setup() {
  Serial.begin(115200); delay(1500);
  WiFi.mode(WIFI_OFF); btStop();
  pinMode(PIN_LED, OUTPUT); led(true);
  LR02.setRxBufferSize(2048);
  LR02.begin(LR02_BAUD, SERIAL_8N1, PIN_LR02_RX, PIN_LR02_TX);
  Serial.println(F("# UCA&Air · estación de tierra (ESP32-C3 + LR02): tramas del avión → líneas $TLM / $SEN"));
  lr02Ok = lr02Configurar();
  led(false);
}

void loop() {
  UcagDatos d; UcagEstadoCaja e; char linea[300];
  while (LR02.available()) {
    const int k = lector.meter((uint8_t)LR02.read(), d, e);
    if (k == 1) { ucagLineaTLM(d, linea, sizeof linea); Serial.println(linea); ultimaBuena = millis(); led(true); }
    if (k == 2) { ucagLineaSEN(e, linea, sizeof linea); Serial.println(linea); ultimaBuena = millis(); led(true); }
  }
  if (millis() - ultimaBuena > 80) led(false);   // destello corto por cada trama recibida

  // Resumen cada 10 s
  static uint32_t tRes = 0;
  if (millis() - tRes >= 10000) {
    tRes = millis();
    if (!ultimaBuena) Serial.printf("# Esperando al avión… (tramas buenas %lu, con CRC mal %lu)\n", (unsigned long)lector.buenas, (unsigned long)lector.malas);
    else Serial.printf("# Tramas buenas %lu, con CRC mal %lu · última hace %.1f s\n", (unsigned long)lector.buenas, (unsigned long)lector.malas, (millis() - ultimaBuena) / 1000.0);
  }

  // Órdenes por USB: INFO y LR02 CONFIG (a mano no se puede cambiar la potencia ni el canal)
  static String s; static uint32_t tUlt = 0; bool listo = false;
  while (Serial.available()) { const char ch = Serial.read(); tUlt = millis(); if (ch == '\n' || ch == '\r') { listo = s.length() > 0; break; } if (s.length() < 120) s += ch; }
  if (s.length() && millis() - tUlt > 300) listo = true;   // por si el monitor no manda fin de línea
  if (listo) {
    String U = s; U.trim(); U.toUpperCase(); s = "";
    if (U == "INFO" || U == "AYUDA" || U == "?") Serial.printf("# LR02 %s · tramas buenas %lu, con CRC mal %lu\n", lr02Ok ? "comprobado" : "SIN comprobar", (unsigned long)lector.buenas, (unsigned long)lector.malas);
    else if (U == "LR02 CONFIG") lr02Ok = lr02Configurar();
    else Serial.println(F("# Órdenes: INFO · LR02 CONFIG (vuelve a configurar y comprobar el LR02)"));
  }
}
