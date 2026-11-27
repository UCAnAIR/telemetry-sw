"""Genera dist/telemetria_ucaair.html (un solo archivo).
La web la sirve el portátil (asistente). Solo para la estación WiFi alternativa
(firmware/_alternativa_estacion_wifi) se copia además a su carpeta data/, junto con ucaair_tlm.h."""
import pathlib, shutil
here = pathlib.Path(__file__).parent
html = (here/'src.html').read_text(encoding='utf-8').replace('__LOGO__', (here/'assets/logo.b64').read_text().strip())
# Sensores, capacidades, referencias en tierra, marcas y análisis: el MISMO código que usa el asistente (sin copiarlo a mano).
import re
sg = (here.parent/'asistente/lib/capacidades.mjs').read_text(encoding='utf-8')
nombres = re.findall(r'^export (?:function|class|const) (\w+)', sg, flags=re.M)
sg = re.sub(r'^export ', '', sg, flags=re.M)
sg = re.sub(r'/\*\*[\s\S]*?\*/', '', sg)              # comentarios de documentación
sg = re.sub(r'^\s*//.*\n', '', sg, flags=re.M)          # comentarios de línea entera
sg = re.sub(r'^[ \t]+', '', sg, flags=re.M)
assert '/*__CAPACIDADES__*/' in html
html = html.replace('/*__CAPACIDADES__*/', 'const CAP=(()=>{\n' + sg + '\nreturn{' + ','.join(nombres) + '}})();')

def aligerar(html):
    """Quita comentarios y sangrías del HTML final (el límite es 400 KB). src.html queda legible.
    Solo líneas enteras de comentario y fuera de plantillas `…` (se cuentan las comillas invertidas)."""
    i = html.index('<script'); j = html.rindex('</script>')
    cab, script, pie = html[:i], html[i:j], html[j:]
    cab = re.sub(r'<!--(?!\[)[\s\S]*?-->', '', cab)
    a = cab.index('<style'); b = cab.index('</style>')
    css = re.sub(r'/\*[\s\S]*?\*/', '', cab[a:b])
    css = re.sub(r'\s*([{};,>])\s*', r'\1', css)        # espacios alrededor de { } ; , > (no se tocan los de dentro de los valores)
    css = re.sub(r'\n+', '\n', css)
    cab = cab[:a] + css + cab[b:]
    cab = re.sub(r'^[ \t]+', '', cab, flags=re.M)
    out, dentro = [], False
    for l in script.split('\n'):
        st = l.strip()
        if not dentro:
            if st.startswith('//') or re.fullmatch(r'/\*.*\*/', st): continue
            l = l.lstrip(' \t')
        out.append(l)
        if (l.count('`') - l.count('\\`')) % 2: dentro = not dentro
    return cab + '\n'.join(out) + pie
html = aligerar(html) if not __import__("os").environ.get("SIN_ALIGERAR") else html
out = here/'dist/telemetria_ucaair.html'; out.write_text(html, encoding='utf-8')
alt = here.parent/'firmware/_alternativa_estacion_wifi/ucaair_estacion_wifi'
if alt.exists():
    (alt/'data').mkdir(exist_ok=True)
    # La estación WiFi sirve index.html.gz si existe (ESPAsyncWebServer): ocupa ~4 veces menos en LittleFS.
    import gzip
    (alt/'data/index.html.gz').write_bytes(gzip.compress(html.encode('utf-8'), 9, mtime=0))
    if (alt/'data/index.html').exists(): (alt/'data/index.html').unlink()
    shutil.copy(here.parent/'firmware/ucaair_estacion_tierra/ucaair_tlm.h', alt/'ucaair_tlm.h')
print(f'OK {out} ({len(html.encode())/1024:.0f} KB)' + (f' · estación WiFi: index.html.gz {(alt/"data/index.html.gz").stat().st_size/1024:.0f} KB' if alt.exists() else ''))
