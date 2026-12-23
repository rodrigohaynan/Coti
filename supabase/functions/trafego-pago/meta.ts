// Acesso à API de anúncios da Meta.
// deno-lint-ignore no-explicit-any
type Qualquer = any;

// A API de anúncios aposenta versões mais rápido que a do WhatsApp
const GRAPH = () => `${Deno.env.get("WA_GRAPH_BASE") ?? "https://graph.facebook.com"}/${Deno.env.get("ADS_GRAPH_VERSION") ?? "v26.0"}`;

export class ErroMeta extends Error {
  constructor(message: string, public codigo = 0, public sub = 0) {
    super(message);
  }
}
export async function meta(caminho: string, token: string, dados?: Qualquer, metodo = dados ? "POST" : "GET"): Promise<Qualquer> {
  const r = await fetch(`${GRAPH()}/${caminho}`, {
    method: metodo,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    ...(dados ? { body: JSON.stringify(dados) } : {}),
    signal: AbortSignal.timeout(40000),
  });
  const j = await r.json().catch(() => ({}));
  if (r.ok && !j.error) return j;
  const e = j.error ?? {};
  throw new ErroMeta([e.error_user_title, e.error_user_msg ?? e.message].filter(Boolean).join(": ") || `Erro HTTP ${r.status}`, e.code, e.error_subcode);
}

/** Traduz os erros mais comuns em algo que dá para resolver. */
export function explicar(e: unknown): { erro: string; mensagem: string } {
  const m = e instanceof ErroMeta ? e : new ErroMeta(String((e as Error)?.message ?? e));
  if (m.sub === 1885183 || /development mode|modo de desenvolvimento/i.test(m.message)) {
    return { erro: "app_dev", mensagem: "A Meta só aceita anúncios quando o app está publicado, e o seu ainda está em modo de desenvolvimento. No painel do app na Meta, abra Publicar, conclua o que ela pedir e tente de novo." };
  }
  if ([102, 190].includes(m.codigo)) return { erro: "token", mensagem: "A Meta não aceitou o acesso: o token venceu ou não foi copiado inteiro. Conecte de novo em Integrações." };
  if ([10, 200, 294].includes(m.codigo) || (m.codigo >= 200 && m.codigo < 300)) {
    return { erro: "permissao", mensagem: `O token não tem permissão para isso. Gere outro com as permissões pedidas em Integrações. (${m.message})` };
  }
  if ([4, 17, 32, 613].includes(m.codigo) || m.codigo === 80004) return { erro: "limite", mensagem: "A Meta pediu para esperar um pouco. Tente de novo em alguns minutos." };
  if (/beneficiary|payer|benefici|pagador/i.test(m.message)) {
    return { erro: "beneficiario", mensagem: "A Meta pede quem paga e quem se beneficia dos anúncios no Brasil. Defina isso nas configurações da conta, no Gerenciador, e tente de novo." };
  }
  return { erro: "meta", mensagem: `A Meta recusou: ${m.message}` };
}
