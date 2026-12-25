// Finta API di Anthropic per le prove su Windows (#59w9): il Claude Code vero ci parla come con quella vera,
// ma non serve un conto. Regole, sull'ultimo messaggio di chi scrive:
//   «crea <nome>»  → chiede a Claude Code di scrivere davvero quel file (strumento Write), poi dice FATTO-151
//   altro          → RISPOSTA-151 e il testo ricevuto
import http from 'node:http';

const testoDi = (c) => (typeof c === 'string' ? c : (c || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n'));

export function rispostaA(corpo) {
  // Tutto ciò che è arrivato dopo l'ultima risposta: Claude Code può aggiungere messaggi suoi in coda.
  const tutti = corpo.messages || [];
  const nuovi = tutti.slice(tutti.findLastIndex((m) => m.role === 'assistant') + 1);
  const esito = nuovi.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).find((b) => b.type === 'tool_result');
  if (esito) return [{ type: 'text', text: (esito.is_error ? 'ERRORE-151 ' : 'FATTO-151 ') + JSON.stringify(esito.content).slice(0, 200) }];
  const t = nuovi.map((m) => testoDi(m.content)).join('\n');
  const m = /CREA:(\S+)/.exec(t);
  if (m && (corpo.tools || []).some((x) => x.name === 'Write')) {
    return [{ type: 'text', text: 'Scrivo il file.' }, { type: 'tool_use', id: 'toolu_' + Date.now(), name: 'Write', input: { file_path: m[1], content: 'scritto da Claude Code\n' } }];
  }
  return [{ type: 'text', text: 'RISPOSTA-151 ' + (/PAROLA:(\S+)/.exec(t) || ['', 'ok'])[1] }];
}

export function accendi(porta = 0) {
  let viste = 0;
  const srv = http.createServer((req, res) => {
    let b = '';
    req.on('data', (d) => { b += d; });
    req.on('end', () => {
      const json = (o, c = 200) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (/count_tokens/.test(req.url)) return json({ input_tokens: 10 });
      if (req.method !== 'POST' || !/\/v1\/messages/.test(req.url)) return json({}, req.method === 'HEAD' ? 200 : 404);
      viste++;
      const corpo = JSON.parse(b);
      const content = rispostaA(corpo);
      const usage = { input_tokens: 10, output_tokens: 10 };
      const stop_reason = content.some((x) => x.type === 'tool_use') ? 'tool_use' : 'end_turn';
      const msg = { id: 'msg_' + viste, type: 'message', role: 'assistant', model: corpo.model, content, stop_reason, stop_sequence: null, usage };
      if (!corpo.stream) return json(msg);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const ev = (type, o) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...o })}\n\n`);
      ev('message_start', { message: { ...msg, content: [], stop_reason: null } });
      content.forEach((c, index) => {
        if (c.type === 'text') {
          ev('content_block_start', { index, content_block: { type: 'text', text: '' } });
          for (const p of c.text.match(/.{1,12}/gs)) ev('content_block_delta', { index, delta: { type: 'text_delta', text: p } });
        } else {
          ev('content_block_start', { index, content_block: { ...c, input: {} } });
          ev('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(c.input) } });
        }
        ev('content_block_stop', { index });
      });
      ev('message_delta', { delta: { stop_reason, stop_sequence: null }, usage });
      ev('message_stop', {});
      res.end();
    });
  });
  return new Promise((ok) => srv.listen(porta, '127.0.0.1', () => ok({ url: 'http://127.0.0.1:' + srv.address().port, viste: () => viste, spegni: () => srv.close() })));
}
