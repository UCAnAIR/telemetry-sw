// Agent SDK falso (sin red ni Claude Code): imita query(), tool(), createSdkMcpServer() y zod.
// Cada paso del guion de una llamada puede ser:
//   {texto}                → lo «escribe» en streaming (eventos stream_event)
//   {herramienta, entrada} → llama a NUESTRA herramienta por el servidor MCP en proceso
//   {error}                → mensaje del asistente con error (authentication_failed, rate_limit…)
//   {limite:{resetsAt}}    → rate_limit_event «rejected» (plan agotado)
//   {lanzar}               → el SDK lanza una excepción
// Opciones de la llamada: {apiKeySource} para el mensaje init (por defecto «none» = suscripción).

/** zod mínimo: solo lo que usa formaZod. */
export const zFalso = (() => {
  const t = tipo => ({ tipo, opcional: false, desc: '', describe(d) { return { ...this, desc: d }; }, optional() { return { ...this, opcional: true }; }, int() { return { ...this, tipo: 'integer' }; } });
  return { string: () => t('string'), number: () => t('number'), boolean: () => t('boolean'), array: i => ({ ...t('array'), items: i }), enum: v => ({ ...t('enum'), valores: v }) };
})();

/**
 * @param {Array<{apiKeySource?:string, pasos:any[]}>} guion  una entrada por llamada a query() (la última se repite)
 */
export function sdkFalso(guion) {
  const llamadas = [];
  const tool = (name, description, forma, handler, extras) => ({ name, description, forma, handler, extras });
  const createSdkMcpServer = o => ({ type: 'sdk', name: o.name, alwaysLoad: o.alwaysLoad, instance: { tools: o.tools } });
  function query({ prompt, options }) {
    llamadas.push({ prompt, options });
    const g = guion[Math.min(llamadas.length - 1, guion.length - 1)];
    return (async function* () {
      yield { type: 'system', subtype: 'init', apiKeySource: g.apiKeySource || 'none', tools: Object.values(options.mcpServers).flatMap(s => s.instance.tools.map(t => `mcp__${s.name}__${t.name}`)) };
      let turnos = 0;
      for (const p of g.pasos) {
        if (options.abortController?.signal.aborted) throw new Error('aborted');
        if (p.lanzar) throw new Error(p.lanzar);
        if (p.limite) { yield { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', ...p.limite } }; continue; }
        if (p.error) { yield { type: 'assistant', error: p.error, message: { content: [{ type: 'text', text: 'API Error' }] } }; continue; }
        turnos++;
        yield { type: 'stream_event', event: { type: 'message_start' } };
        if (p.texto) {
          for (const trozo of p.texto.match(/.{1,7}/gs)) { yield { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: trozo } } }; await new Promise(r => setTimeout(r, 1)); }
          yield { type: 'assistant', message: { content: [{ type: 'text', text: p.texto }] } };
        }
        if (p.herramienta) {
          const nombre = `mcp__ucaair__${p.herramienta}`;
          if (!options.allowedTools.includes(nombre)) throw new Error('herramienta no permitida: ' + nombre);
          yield { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu' + turnos, name: nombre, input: p.entrada || {} }] } };
          const t = options.mcpServers.ucaair.instance.tools.find(x => x.name === p.herramienta);
          const r = await t.handler(p.entrada || {});
          p.resultado?.(r);
          yield { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu' + turnos, content: r.content }] } };
        }
      }
      const texto = g.pasos.filter(p => p.texto).map(p => p.texto).join('\n\n');
      yield { type: 'result', subtype: 'success', is_error: false, result: texto, num_turns: turnos, usage: { input_tokens: 3000, output_tokens: 300 }, total_cost_usd: 0.02 };
    })();
  }
  return { llamadas, piezas: async () => ({ query, tool, createSdkMcpServer, z: zFalso }) };
}
