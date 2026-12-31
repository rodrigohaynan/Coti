// =====================================================================
// WhatsApp Cloud API: leitura do webhook, assinatura e envio.
// As funções de montagem/leitura são puras e testadas.
// =====================================================================
import type { Opcao, Saida } from "./motor.ts";
import { arquivoDaMeta, ehInstagram, enviarInstagram } from "./instagram.ts";

export const GRAPH_VERSION = Deno.env.get("WA_GRAPH_VERSION") ?? "v24.0";
// WA_GRAPH_BASE permite apontar para um simulador em testes
const GRAPH = `${Deno.env.get("WA_GRAPH_BASE") ?? "https://graph.facebook.com"}/${GRAPH_VERSION}`;

// ---------------------------------------------------------------------
// Webhook: eventos normalizados
// ---------------------------------------------------------------------
export interface MensagemRecebida {
  tipo: "mensagem";
  phone_number_id: string;
  wa_id: string;
  nome?: string;
  wa_message_id: string;
  timestamp: number;
  formato: string; // text, interactive, image, audio...
  texto?: string; // texto digitado, título do botão ou legenda
  id_opcao?: string; // id do botão/lista clicado
  midia_id?: string;
  referral?: Record<string, unknown>; // veio de anúncio Click-to-WhatsApp
  bruto: Record<string, unknown>;
}

export interface StatusRecebido {
  tipo: "status";
  phone_number_id: string;
  wa_message_id: string;
  status: "enviada" | "entregue" | "lida" | "falhou";
  erro?: string;
}

export type EventoWhatsApp = MensagemRecebida | StatusRecebido;

const MAPA_STATUS: Record<string, StatusRecebido["status"]> = {
  sent: "enviada",
  delivered: "entregue",
  read: "lida",
  failed: "falhou",
};

const ROTULO_MIDIA: Record<string, string> = {
  image: "📷 Imagem",
  audio: "🎤 Áudio",
  video: "🎬 Vídeo",
  document: "📄 Documento",
  sticker: "Figurinha",
  location: "📍 Localização",
  contacts: "👤 Contato",
};

// deno-lint-ignore no-explicit-any
type Qualquer = any;

export function extrairEventos(corpo: Qualquer): EventoWhatsApp[] {
  const eventos: EventoWhatsApp[] = [];
  if (corpo?.object !== "whatsapp_business_account") return eventos;

  for (const entry of corpo.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== "messages") continue;
      const v = change.value ?? {};
      const phone_number_id: string = v.metadata?.phone_number_id;
      const nomes = new Map<string, string>();
      for (const c of v.contacts ?? []) nomes.set(c.wa_id, c.profile?.name);

      for (const m of v.messages ?? []) {
        const ev: MensagemRecebida = {
          tipo: "mensagem",
          phone_number_id,
          wa_id: m.from,
          nome: nomes.get(m.from),
          wa_message_id: m.id,
          timestamp: Number(m.timestamp) || Math.floor(Date.now() / 1000),
          formato: m.type,
          referral: m.referral,
          bruto: m,
        };
        switch (m.type) {
          case "text":
            ev.texto = m.text?.body;
            break;
          case "interactive": {
            const r = m.interactive?.button_reply ?? m.interactive?.list_reply ?? (m.interactive?.nfm_reply ? { title: "[respondeu ao formulário]" } : null);
            ev.texto = r?.title;
            ev.id_opcao = r?.id;
            break;
          }
          case "button": // resposta rápida de template
            ev.texto = m.button?.text;
            ev.id_opcao = m.button?.payload;
            break;
          case "image":
          case "video":
          case "document":
          case "audio":
          case "sticker":
            ev.midia_id = m[m.type]?.id;
            ev.texto = m[m.type]?.caption;
            break;
          case "location":
            ev.texto = [m.location?.name, m.location?.address].filter(Boolean).join(" — ") ||
              `${m.location?.latitude},${m.location?.longitude}`;
            break;
        }
        eventos.push(ev);
      }

      for (const s of v.statuses ?? []) {
        const status = MAPA_STATUS[s.status];
        if (!status) continue;
        const erro = s.errors?.[0];
        eventos.push({
          tipo: "status",
          phone_number_id,
          wa_message_id: s.id,
          status,
          erro: erro ? `${erro.code ?? ""} ${erro.title ?? ""} ${erro.error_data?.details ?? ""}`.trim() : undefined,
        });
      }
    }
  }
  return eventos;
}

/** Texto curto para listar a mensagem no painel. */
export function resumoMensagem(ev: MensagemRecebida): string {
  if (ev.texto) return ev.texto;
  return ROTULO_MIDIA[ev.formato] ?? "Mensagem";
}

// ---------------------------------------------------------------------
// Assinatura X-Hub-Signature-256
// ---------------------------------------------------------------------
export async function assinaturaValida(
  corpoBruto: string,
  cabecalho: string | null,
  segredo: string,
): Promise<boolean> {
  if (!cabecalho?.startsWith("sha256=")) return false;
  const chave = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(segredo),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const assinatura = await crypto.subtle.sign("HMAC", chave, new TextEncoder().encode(corpoBruto));
  const esperado = Array.from(new Uint8Array(assinatura)).map((b) => b.toString(16).padStart(2, "0")).join("");
  const recebido = cabecalho.slice(7);
  if (recebido.length !== esperado.length) return false;
  let dif = 0;
  for (let i = 0; i < esperado.length; i++) dif |= esperado.charCodeAt(i) ^ recebido.charCodeAt(i);
  return dif === 0;
}

// ---------------------------------------------------------------------
// Montagem de mensagens de saída
// ---------------------------------------------------------------------
const corta = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export function payloadSaida(para: string, saida: Saida): Record<string, unknown> {
  const base = { messaging_product: "whatsapp", recipient_type: "individual", to: para };
  if (saida.tipo === "texto") {
    return { ...base, type: "text", text: { body: corta(saida.texto, 4096), preview_url: true } };
  }
  if (saida.tipo === "botoes") {
    return {
      ...base,
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: corta(saida.texto, 1024) },
        action: {
          buttons: saida.opcoes.slice(0, 3).map((o: Opcao) => ({
            type: "reply",
            reply: { id: o.id, title: corta(o.titulo, 20) },
          })),
        },
      },
    };
  }
  return {
    ...base,
    type: "interactive",
    interactive: {
      type: "list",
      body: { text: corta(saida.texto, 1024) },
      action: {
        button: corta(saida.botao, 20),
        sections: [{
          title: "Opções",
          rows: saida.opcoes.slice(0, 10).map((o: Opcao) => ({
            id: o.id,
            title: corta(o.titulo, 24),
            ...(o.descricao ? { description: corta(o.descricao, 72) } : {}),
          })),
        }],
      },
    },
  };
}

export function payloadImagem(para: string, link: string, legenda?: string) {
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: para,
    type: "image",
    image: { link, ...(legenda ? { caption: corta(legenda, 1024) } : {}) },
  };
}

/** PDF já guardado na Meta (subirPdf). */
export function payloadDocumento(para: string, id: string, nome: string) {
  return { messaging_product: "whatsapp", recipient_type: "individual", to: para, type: "document", document: { id, filename: nome } };
}

export function payloadTemplate(para: string, nome: string, idioma = "pt_BR", parametros: string[] = []) {
  return {
    messaging_product: "whatsapp",
    to: para,
    type: "template",
    template: {
      name: nome,
      language: { code: idioma },
      ...(parametros.length
        ? { components: [{ type: "body", parameters: parametros.map((text) => ({ type: "text", text })) }] }
        : {}),
    },
  };
}

/** Texto legível de uma saída, para gravar no histórico. */
export function textoDaSaida(saida: Saida): string {
  if (saida.tipo === "texto") return saida.texto;
  return `${saida.texto}\n${saida.opcoes.map((o, i) => `${i + 1}. ${o.titulo}`).join("\n")}`;
}

// ---------------------------------------------------------------------
// Chamadas à Graph API
// ---------------------------------------------------------------------
export class ErroWhatsApp extends Error {
  constructor(message: string, public codigo?: number, public detalhes?: unknown) {
    super(message);
  }
}

/** Token vencido, revogado ou inválido: nada mais sai até trocar o token. */
export const tokenRecusado = (e: unknown) => e instanceof ErroWhatsApp && [0, 102, 190].includes(e.codigo ?? -1);

async function graph(caminho: string, token: string, init: RequestInit = {}): Promise<Qualquer> {
  const resp = await fetch(`${GRAPH}/${caminho}`, {
    ...init,
    // Em formulário, quem define o Content-Type é o fetch
    headers: { Authorization: `Bearer ${token}`, ...(init.body instanceof FormData ? {} : { "Content-Type": "application/json" }), ...(init.headers ?? {}) },
  });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const e = json?.error ?? {};
    const texto = e.error_user_msg ?? e.message ?? `Erro HTTP ${resp.status}`;
    const erro = new ErroWhatsApp(texto, e.code ?? (resp.status === 401 ? 190 : undefined), json);
    if (tokenRecusado(erro)) erro.message = `A Meta recusou o acesso do número. Troque o token. (${erro.codigo}: ${texto})`;
    throw erro;
  }
  return json;
}

/**
 * Celular do Brasil no outro formato (com/sem o 9 depois do DDD).
 * Contas antigas chegam sem o 9 no wa_id; a lista de teste da Meta guarda com o 9.
 */
export function outroFormatoBR(numero: string): string | null {
  if (/^55\d{2}[6-9]\d{7}$/.test(numero)) return numero.slice(0, 4) + "9" + numero.slice(4);
  if (/^55\d{2}9[6-9]\d{7}$/.test(numero)) return numero.slice(0, 4) + numero.slice(5);
  return null;
}

/** Envia e devolve o wamid gerado pela Meta. */
export async function enviar(phoneNumberId: string, token: string, payload: Record<string, unknown>): Promise<string> {
  if (ehInstagram(payload.to as string)) return await enviarInstagram(phoneNumberId, token, payload);
  const mandar = async (p: Record<string, unknown>) =>
    (await graph(`${phoneNumberId}/messages`, token, { method: "POST", body: JSON.stringify(p) }))?.messages?.[0]?.id;
  try {
    return await mandar(payload);
  } catch (e) {
    const alt = typeof payload.to === "string" ? outroFormatoBR(payload.to) : null;
    if (!(e instanceof ErroWhatsApp) || e.codigo !== 131030 || !alt) throw e;
    return await mandar({ ...payload, to: alt });
  }
}

/** Guarda um PDF na Meta e devolve o id. Assim a recusa aparece na hora, e não depois que a assistente já disse que mandou. */
export async function subirPdf(phoneNumberId: string, token: string, bytes: Uint8Array, nome: string): Promise<string> {
  const f = new FormData();
  f.set("messaging_product", "whatsapp");
  f.set("type", "application/pdf");
  f.set("file", new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" }), nome);
  const id = (await graph(`${phoneNumberId}/media`, token, { method: "POST", body: f, signal: AbortSignal.timeout(20000) }))?.id;
  if (!id) throw new ErroWhatsApp("A Meta não guardou o arquivo");
  return String(id);
}

/** Id do formulário (Flow) publicado. Cria, ou publica o rascunho que ficou. Empresa não verificada na Meta não publica: "Blocked by Integrity" (139000). */
export async function criarFluxo(wabaId: string, token: string, nome: string, definicao: unknown): Promise<string> {
  const lista = ((await graph(`${wabaId}/flows?fields=id,name,status,validation_errors&limit=100`, token)).data ?? []) as Qualquer[];
  const pronto = lista.find((f) => f.name === nome && f.status === "PUBLISHED");
  if (pronto) return String(pronto.id);
  const rascunho = lista.find((f) => f.name === nome && f.status === "DRAFT" && !f.validation_errors?.length);
  if (rascunho) {
    await graph(`${rascunho.id}/publish`, token, { method: "POST" });
    return String(rascunho.id);
  }
  const r = await graph(`${wabaId}/flows`, token, { method: "POST", body: JSON.stringify({ name: nome, categories: ["OTHER"], flow_json: JSON.stringify(definicao), publish: true }) });
  if (r?.validation_errors?.length) throw new ErroWhatsApp(`Formulário recusado: ${JSON.stringify(r.validation_errors).slice(0, 400)}`);
  return String(r.id);
}

/** Marca como lida e, se pedido, mostra "digitando…" (some ao enviar ou após 25s). */
export async function marcarComoLida(phoneNumberId: string, token: string, waMessageId: string, digitando = false) {
  if (ehInstagram(waMessageId)) return;
  await graph(`${phoneNumberId}/messages`, token, {
    method: "POST",
    body: JSON.stringify({
      messaging_product: "whatsapp",
      status: "read",
      message_id: waMessageId,
      ...(digitando ? { typing_indicator: { type: "text" } } : {}),
    }),
  });
}

/** Tempo de "digitação" proporcional ao tamanho do texto (0,8s a 3,5s). */
export function tempoDigitando(texto: string): number {
  const fator = Number(Deno.env.get("WA_ATRASO_DIGITANDO") ?? "1");
  return Math.round(Math.min(800 + texto.length * 15, 3500) * fator);
}

export async function dadosDoNumero(phoneNumberId: string, token: string) {
  return await graph(`${phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`, token);
}

/**
 * Troca um token de usuário de curta duração (1–2h) por um de ~60 dias.
 * Se o token já for permanente (usuário do sistema), a Meta recusa e
 * devolvemos o original.
 */
export async function tokenLongo(token: string): Promise<{ token: string; expiraEm: string | null }> {
  const appId = Deno.env.get("WA_APP_ID");
  const segredo = Deno.env.get("WA_APP_SECRET");
  if (!appId || !segredo) return { token, expiraEm: null };
  const url = `${GRAPH}/oauth/access_token?grant_type=fb_exchange_token&client_id=${appId}` +
    `&client_secret=${encodeURIComponent(segredo)}&fb_exchange_token=${encodeURIComponent(token)}`;
  try {
    const r = await fetch(url);
    const j = await r.json();
    if (!r.ok || !j.access_token) return { token, expiraEm: null };
    const expiraEm = j.expires_in ? new Date(Date.now() + j.expires_in * 1000).toISOString() : null;
    return { token: j.access_token, expiraEm };
  } catch {
    return { token, expiraEm: null };
  }
}

/** Ativa o número na Cloud API. O PIN vira a confirmação em duas etapas do número. */
export async function registrarNumero(phoneNumberId: string, token: string, pin: string) {
  return await graph(`${phoneNumberId}/register`, token, {
    method: "POST",
    body: JSON.stringify({ messaging_product: "whatsapp", pin }),
  });
}

export async function assinarWebhookDaWaba(wabaId: string, token: string) {
  return await graph(`${wabaId}/subscribed_apps`, token, { method: "POST" });
}

/** Busca a URL temporária de uma mídia recebida e baixa o arquivo. */
export async function baixarMidia(midiaId: string, token: string): Promise<Response> {
  if (arquivoDaMeta(midiaId)) return await fetch(midiaId, { redirect: "error" }); // Instagram: já vem o endereço
  const info = await graph(midiaId, token);
  return await fetch(info.url, { headers: { Authorization: `Bearer ${token}` } });
}
