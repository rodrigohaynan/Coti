// =====================================================================
// Instagram Direct. Aceita os dois tipos de token da Meta:
//  - login unificado (apps novos): token de usuário do sistema, em
//    graph.facebook.com, que não expira;
//  - login do Instagram (apps antigos): token "IG...", em
//    graph.instagram.com, renovado a cada 60 dias.
// Lê as conversas pela Conversations API, sem depender do webhook (que a
// Meta só entrega com o app publicado). Na base, contato e mensagem do
// Instagram levam o prefixo "ig:" para não se misturar com telefones.
// =====================================================================
import { ErroWhatsApp, type MensagemRecebida, tokenRecusado } from "./whatsapp.ts";

// deno-lint-ignore no-explicit-any
type Qualquer = any;
const doInstagram = (token: string) => /^IG/.test(token);
const base = (token: string) => `https://graph.${doInstagram(token) ? "instagram" : "facebook"}.com`;
const VERSAO = Deno.env.get("IG_GRAPH_VERSION") ?? "v24.0";

export const ehInstagram = (id: string | null | undefined) => !!id?.startsWith("ig:");
const semPrefixo = (id: string) => id.replace(/^ig:/, "");

async function ig(caminho: string, token: string, corpo?: unknown): Promise<Qualquer> {
  const r = await fetch(`${base(token)}/${VERSAO}/${caminho}`, {
    method: corpo ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, ...(corpo ? { "Content-Type": "application/json" } : {}) },
    ...(corpo ? { body: JSON.stringify(corpo) } : {}),
    signal: AbortSignal.timeout(20000),
  });
  const dados = await r.json().catch(() => ({}));
  if (r.ok) return dados;
  const e = dados?.error ?? {};
  const texto = e.error_user_msg ?? e.message ?? `Erro HTTP ${r.status}`;
  const erro = new ErroWhatsApp(texto, e.code ?? (r.status === 401 ? 190 : undefined), dados);
  if (erro.codigo === 10 && corpo) {
    erro.message = `O Instagram não deixou o CRM responder a esta pessoa. Responda pelo aplicativo do Instagram. (${texto})`;
  }
  if (tokenRecusado(erro)) erro.message = `O Instagram recusou o acesso. Troque o token. (${erro.codigo}: ${texto})`;
  throw erro;
}

// ---------------------------------------------------------------------
// Envio
// ---------------------------------------------------------------------
/** O Direct aceita até 1000 bytes por mensagem e não tem negrito. */
export function partes(texto: string, limite = 1000): string[] {
  const bytes = (s: string) => new TextEncoder().encode(s).length;
  const saida: string[] = [];
  let atual = "";
  const pedacos = texto.replace(/\*([^*\n]+)\*/g, "$1").trim().split(/(?<=\n)|(?<= )/);
  for (let p of pedacos) {
    if (bytes(atual + p) > limite && atual) {
      saida.push(atual.trim());
      atual = "";
    }
    while (bytes(p) > limite) {
      const corte = [...p].slice(0, Math.floor(limite / 4)).join("");
      saida.push(corte);
      p = p.slice(corte.length);
    }
    atual += p;
  }
  if (atual.trim()) saida.push(atual.trim());
  return saida.filter(Boolean);
}

/** Recebe o mesmo payload do WhatsApp e envia no formato do Instagram. */
export async function enviarInstagram(contaId: string, token: string, payload: Qualquer): Promise<string> {
  const recipient = { id: semPrefixo(payload.to) };
  const mandar = async (message: unknown) => (await ig(`${contaId}/messages`, token, { recipient, message })).message_id;
  let texto = payload.text?.body ?? payload.image?.caption ?? "";
  if (payload.type === "interactive") {
    const a = payload.interactive.action;
    const opcoes: string[] = a.buttons?.map((b: Qualquer) => b.reply.title) ??
      a.sections?.flatMap((s: Qualquer) => s.rows.map((r: Qualquer) => r.title)) ?? [];
    texto = `${payload.interactive.body.text}\n${opcoes.map((o, i) => `${i + 1}. ${o}`).join("\n")}`;
  } else if (!["text", "image"].includes(payload.type)) {
    throw new ErroWhatsApp("O Instagram não aceita esse tipo de mensagem.");
  }
  let id = "";
  if (payload.type === "image") {
    id = await mandar({ attachment: { type: "image", payload: { url: payload.image.link } } });
  }
  for (const t of partes(texto)) id = await mandar({ text: t });
  return `ig:${id}`;
}

/** Só baixa arquivos dos servidores da Meta. */
export function arquivoDaMeta(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && /\.(cdninstagram\.com|fbcdn\.net|fbsbx\.com)$/.test("." + u.hostname);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------
// Conta e token
// ---------------------------------------------------------------------
export interface Conta {
  id: string; // id da conta profissional, usado nas mensagens
  idApp: string;
  usuario: string;
  nome: string;
}
/** Contas que o token alcança. No login unificado, "me" é o usuário do sistema e as contas ficam atribuídas a ele. */
export async function contasDoToken(token: string): Promise<Conta[]> {
  if (!doInstagram(token)) {
    const { data } = await ig("me/assigned_instagram_accounts?fields=id,username&limit=50", token);
    return (data ?? []).map((c: Qualquer) => ({ id: String(c.id), idApp: String(c.id), usuario: c.username ?? "", nome: c.username ?? "" }));
  }
  const c = await ig("me?fields=id,user_id,username,name", token);
  return [{ id: String(c.user_id ?? c.id), idApp: String(c.id), usuario: c.username ?? "", nome: c.name ?? c.username ?? "" }];
}
export const testarConversas = (token: string, contaId: string) => ig(`${contaId}/conversations?platform=instagram&limit=1`, token);
/** Liga o app às mensagens da conta. Sem isso, a Meta pode não reconhecer a conversa na hora de responder. */
export const assinar = (token: string, contaId: string) =>
  ig(`${contaId}/subscribed_apps`, token, { subscribed_fields: ["messages"] });
/** Renova o token de 60 dias. Devolve null se não precisa ou ainda não dá para renovar. */
export async function renovarToken(token: string): Promise<string | null> {
  if (!doInstagram(token)) return null;
  const r = await fetch(`${base(token)}/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token)}`, {
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  return (r?.ok && (await r.json().catch(() => null))?.access_token) || null;
}
export async function perfil(igsid: string, token: string): Promise<{ nome: string; usuario: string } | null> {
  const p = await ig(`${semPrefixo(igsid)}?fields=name,username`, token).catch(() => null);
  return p ? { nome: p.name || (p.username ? "@" + p.username : ""), usuario: p.username ?? "" } : null;
}
/** Foto de perfil. null: a pessoa não tem foto. Erro: a Meta não respondeu, e a foto guardada continua valendo. */
export async function fotoDoPerfil(igsid: string, token: string): Promise<{ bytes: Uint8Array; tipo: string } | null> {
  const { profile_pic } = await ig(`${semPrefixo(igsid)}?fields=profile_pic`, token);
  if (!profile_pic) return null;
  const r = await fetch(profile_pic, { signal: AbortSignal.timeout(15000) });
  const tipo = (r.headers.get("content-type") ?? "").split(";")[0];
  if (!r.ok || !/^image\/(jpeg|png|webp)$/.test(tipo)) throw new Error(`Foto de perfil: ${r.status} ${tipo}`);
  return { bytes: new Uint8Array(await r.arrayBuffer()), tipo };
}

// ---------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------
// Áudio gravado no Direct, anúncio e publicação compartilhada chegam iguais: só is_unsupported, sem dizer o que é
const INICIO = "[Mensagem que o Instagram não libera para o CRM";
const ARQUIVO = "[enviou um arquivo ou uma publicação]";
export const NAO_LIBERADA = `${INICIO}: áudio ou publicação compartilhada. Abra no Instagram para ver]`;
/**
 * Quem toca no anúncio manda o cartão dele junto com o texto pronto. Colado a um texto do cliente,
 * o que não abre é esse cartão, e não um áudio: sai do que a IA lê. O resto fica com o aviso atual.
 */
export function semCartoes<T extends { direcao: string; texto?: string | null; criado_em: string }>(msgs: T[]): T[] {
  const fechada = (m: T) => m.direcao === "entrada" && !!m.texto?.startsWith(INICIO);
  // O número de telefone digitado chega com um cartão de contato ao lado
  const cartao = (m: T) => fechada(m) || (m.direcao === "entrada" && m.texto === ARQUIVO);
  const textos = msgs.filter((m) => m.direcao === "entrada" && m.texto && !m.texto.startsWith("[")).map((m) => Date.parse(m.criado_em));
  return msgs.filter((m) => !cartao(m) || !textos.some((t) => Math.abs(t - Date.parse(m.criado_em)) <= 5000))
    .map((m) => (fechada(m) ? { ...m, texto: NAO_LIBERADA } : m));
}
export interface MensagemIG {
  id: string;
  quando: number; // ms
  minha: boolean; // enviada pela conta (robô, CRM ou aplicativo)
  outro: { id: string; usuario: string };
  texto: string;
  formato: string;
  arquivo?: string;
}
/** O que chegou no lugar do texto, em palavras. */
function semTexto(m: Qualquer): string {
  const link = m.shares?.data?.[0]?.link;
  if (link) return `[Compartilhou: ${String(link).split("?")[0]}]`;
  if (m.story?.mention) return "[Mencionou você em um story]";
  if (m.story) return "[Respondeu ao seu story]";
  return m.is_unsupported ? NAO_LIBERADA : "";
}
function anexo(m: Qualquer): { formato: string; arquivo?: string } {
  const a = m.attachments?.data?.[0];
  if (a?.image_data?.url) return { formato: "image", arquivo: a.image_data.url };
  if (a?.video_data?.url) return { formato: "video", arquivo: a.video_data.url };
  if (a?.file_url) {
    const audio = /audio/i.test(`${a.mime_type ?? ""} ${a.name ?? ""}`) || /\.(m4a|aac|ogg|mp3|mp4|wav)(\?|$)/i.test(a.file_url);
    return { formato: audio ? "audio" : "document", arquivo: a.file_url };
  }
  return { formato: m.message ? "text" : "arquivo" };
}
export function lerMensagem(m: Qualquer, conta: Conta): MensagemIG | null {
  const meu = (p: Qualquer) =>
    !!p && ([conta.id, conta.idApp].includes(String(p.id)) || (!!conta.usuario && p.username === conta.usuario));
  const minha = meu(m.from);
  const outro = minha ? (m.to?.data ?? []).find((p: Qualquer) => !meu(p)) : m.from;
  const quando = Date.parse(String(m.created_time ?? "").replace(/\+0000$/, "Z"));
  if (!m.id || !outro?.id || !quando) return null;
  return {
    id: `ig:${m.id}`,
    quando,
    minha,
    outro: { id: `ig:${outro.id}`, usuario: outro.username ?? "" },
    texto: m.message || semTexto(m),
    ...anexo(m),
  };
}
/**
 * Conversas mexidas desde a última leitura, cada uma com as mensagens em ordem.
 * Uma conversa com problema não impede as outras: volta em `falhas`.
 */
export async function conversasRecentes(
  token: string,
  desde: number,
  conta: Conta,
): Promise<{ conversas: MensagemIG[][]; falhas: string[] }> {
  const mexidas: Qualquer[] = [];
  let depois = "";
  for (let pagina = 0; pagina < 4; pagina++) {
    const r = await ig(`${conta.id}/conversations?platform=instagram&fields=id,updated_time&limit=25${depois}`, token);
    const novas = (r.data ?? []).filter((c: Qualquer) =>
      !c.updated_time || Date.parse(String(c.updated_time).replace(/\+0000$/, "Z")) >= desde
    );
    mexidas.push(...novas);
    const cursor = r.paging?.next && r.paging?.cursors?.after;
    if (!cursor || novas.length < (r.data ?? []).length) break; // as demais são mais antigas
    depois = `&after=${encodeURIComponent(cursor)}`;
  }
  const conversas: MensagemIG[][] = [];
  const falhas: string[] = [];
  for (const c of mexidas) {
    try {
      conversas.push(await lerConversa(c));
    } catch (e) {
      if (tokenRecusado(e)) throw e;
      falhas.push(String((e as Error)?.message ?? e));
    }
  }
  return { conversas, falhas };

  async function lerConversa(c: Qualquer): Promise<MensagemIG[]> {
    const campos = "id,created_time,from,to,message";
    let lista: Qualquer[];
    try {
      lista = (await ig(`${c.id}?fields=messages{${campos},attachments,shares,story,is_unsupported}`, token)).messages?.data ?? [];
    } catch (e) {
      if (tokenRecusado(e) || !(e instanceof ErroWhatsApp) || e.codigo !== 100) throw e;
      // Forma mínima descrita na documentação: uma consulta por mensagem
      const ids = ((await ig(`${c.id}?fields=messages`, token)).messages?.data ?? []).slice(0, 8);
      lista = [];
      for (const m of ids) {
        const uma = await ig(`${m.id}?fields=${campos}`, token).catch(() => null);
        if (uma) lista.push(uma);
      }
    }
    return lista.map((m) => lerMensagem(m, conta)).filter((m) => !!m).sort((a, b) => a.quando - b.quando);
  }
}

export function comoRecebida(m: MensagemIG, contaId: string, nome?: string): MensagemRecebida {
  const texto = m.texto || (m.formato === "arquivo" ? ARQUIVO : undefined);
  return {
    tipo: "mensagem",
    phone_number_id: contaId,
    wa_id: m.outro.id,
    nome,
    wa_message_id: m.id,
    timestamp: m.quando / 1000,
    formato: m.formato === "arquivo" ? "text" : m.formato,
    texto,
    midia_id: m.arquivo,
    bruto: { id: m.id },
  };
}
