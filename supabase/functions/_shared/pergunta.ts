// Dúvida que só o corretor sabe: ele recebe um aviso, responde uma vez e o robô continua a conversa.
// deno-lint-ignore no-explicit-any
type Qualquer = any;
const JANELA_RESPOSTA = 10 * 60_000; // ele pode responder em mais de uma mensagem

/** Se a mensagem do corretor responde a uma dúvida do robô, devolve o estado novo: a conversa segue com o robô. */
export function respondeuPergunta(conversa: { status: string; fluxo_estado?: Qualquer }, agora = Date.now()): Qualquer | null {
  const p = conversa.fluxo_estado?.pergunta;
  if (conversa.status !== "bot" || !p || (p.respondida_em && agora - Date.parse(p.respondida_em) > JANELA_RESPOSTA)) return null;
  return { ...conversa.fluxo_estado, pergunta: { ...p, respondida_em: p.respondida_em ?? new Date(agora).toISOString() } };
}
