<img src="web_telemetria/web/assets/gabriel_256.png" width="96" align="right" alt="Icono de Gabriel">

# Gabriel · Telemetría para pruebas de vuelo · UCA&Air

*Gabriel*, como el arcángel mensajero: lleva las noticias del cielo a la tierra (del avión al suelo).

Carpeta `gabriel/` de la rama `feat/telemetria-pruebas-de-vuelo`: caja de telemetría del avión (ESP32-C3 + GPS u-blox M10 + radio DX-LR02 a 433 MHz),
estación de tierra (LR02 + adaptador USB) y programa del portátil con la web.

Historial de versiones: [`CHANGELOG.md`](CHANGELOG.md).

**Empieza por [`GUIA_PUESTA_EN_MARCHA.txt`](GUIA_PUESTA_EN_MARCHA.txt)**: montaje, carga del programa, configuración legal de la radio,
estación de tierra y problemas típicos.

| Carpeta | Qué hay |
|---|---|
| `firmware/caja_avion/` | Programa de la caja del avión (abrir `caja_avion.ino` en el IDE de Arduino 2). **Probado en placa** el 27/11/2026. |
| `firmware/estacion_tierra/` | Opcional: estación de tierra con un segundo ESP32-C3 + LR02 (sin probar en placa). |
| `firmware/pruebas/` | Pruebas del formato de las tramas en el ordenador (`g++ -std=c++17 prueba_ucag.cpp`). |
| `web_telemetria/` | Programa del portátil (Node.js) y la web. Cualquiera puede alojarlo en su ordenador: `Instalar.bat` y luego `Iniciar.bat` (detalles en `web_telemetria/asistente/LEEME.md`). La web sola, sin el portátil, está en `web_telemetria/web/dist/telemetria_ucaair.html` (con simulador). |

Radio: 434,4 MHz, 10 dBm, SF7/125 kHz, ≤10 % del tiempo (banda ICM 433,05–434,79 MHz, CNAF UN-30).
La caja comprueba en cada arranque que su LR02 está en esos valores y, si no, no emite.

Daniel Morales Mendoza · Área de Electrónica, UCA&Air — Universidad de Cádiz
