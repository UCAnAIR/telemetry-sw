# Base de conocimiento de la IA

La IA la consulta con la herramienta `buscar_conocimiento` y cita el archivo del que saca cada dato.

- `aeromodelos.md`, `propulsion.md`, `sensores.md`, `magnitudes_web.md`: escritos para este proyecto. Los valores típicos son **rangos orientativos** (con su fuente cuando la hay); no son especificaciones de vuestro avión.
- `normativa/`: suelta aquí los reglamentos de competición o la normativa (PDF, `.md` o `.txt`). Se indexan al arrancar el asistente (y cada vez que cambian).
  - Los `.md` y `.txt` siempre se leen bien.
  - De los PDF se saca el texto sin librerías externas. Funciona con PDF «de texto» normales; si un PDF está escaneado (imagen) o usa fuentes con codificación especial, se avisa en la ventana negra de que no se ha podido leer: en ese caso, copia su texto a un `.txt` con el mismo nombre.

Para añadir conocimiento propio, crea otro `.md` aquí con títulos `##` cortos: cada título es un trozo que la búsqueda puede devolver.
