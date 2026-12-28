// =====================================================================
// Visitas do CRM -> Google Agenda. Mão única: o CRM manda.
// Acesso por conta de serviço do Google: a pessoa compartilha a agenda
// com o e-mail dela. A chave fica só no segredo GOOGLE_AGENDA_CHAVE.
// =====================================================================
import { mapaDe } from "../_shared/detalhes.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { avisar } from "../_shared/avisos.ts";

// deno-lint-ignore no-explicit-any
type Qualquer = any;
export class ErroGoogle extends Error {
  constructor(mensagem: string, readonly status = 0) {
    super(mensagem);
  }
}

/** Aceita o arquivo JSON inteiro que o Google baixa. */
export function chave(): { email: string; pem: string } | null {
  try {
    const c = JSON.parse(Deno.env.get("GOOGLE_AGENDA_CHAVE") ?? "");
    return c.client_email && c.private_key ? { email: c.client_email, pem: c.private_key } : null;
  } catch {
    return null;
  }
}

const b64 = (d: Uint8Array | string) =>
  btoa(String.fromCharCode(...(typeof d === "string" ? new TextEncoder().encode(d) : d))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
let guardado = { token: "", ate: 0, email: "" };
async function acesso(): Promise<string> {
  const c = chave();
  if (!c) throw new ErroGoogle("Falta colar no Supabase a chave do Google.");
  if (guardado.email === c.email && guardado.ate > Date.now()) return guardado.token;
  const agora = Math.floor(Date.now() / 1000);
  const corpo = `${b64(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64(JSON.stringify({
    iss: c.email, scope: "https://www.googleapis.com/auth/calendar.events", aud: "https://oauth2.googleapis.com/token", iat: agora, exp: agora + 3600,
  }))}`;
  let assinatura: Uint8Array;
  try {
    const der = Uint8Array.from(atob(c.pem.replace(/-----[^-]+-----|\s/g, "")), (x) => x.charCodeAt(0));
    const k = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
    assinatura = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", k, new TextEncoder().encode(corpo)));
  } catch {
    throw new ErroGoogle("A chave do Google está incompleta. Cole de novo o arquivo inteiro.");
  }
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${corpo}.${b64(assinatura)}` }),
  });
  const d = await r.json().catch(() => ({}));
  if (!d.access_token) throw new ErroGoogle("O Google recusou a chave. Crie outra e cole de novo no Supabase.", r.status);
  guardado = { token: d.access_token, ate: Date.now() + 50 * 60_000, email: c.email };
  return d.access_token;
}
async function google(calendario: string, caminho: string, metodo = "GET", corpo?: unknown): Promise<Qualquer> {
  const r = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendario)}/events${caminho}`, {
    method: metodo,
    signal: AbortSignal.timeout(15000),
    headers: { Authorization: `Bearer ${await acesso()}`, "content-type": "application/json" },
    ...(corpo ? { body: JSON.stringify(corpo) } : {}),
  });
  const d = await r.json().catch(() => ({}));
  if (r.ok) return d;
  const motivo = JSON.stringify(d.error ?? "");
  if (/accessNotConfigured|SERVICE_DISABLED/.test(motivo)) throw new ErroGoogle("Falta ativar a API do Google Agenda no projeto do Google Cloud.", 403);
  if (r.status === 404 && !caminho.startsWith("/")) throw new ErroGoogle(`O Google não achou essa agenda. Confira o e-mail e se ela foi compartilhada com ${chave()?.email}.`, 404);
  if (r.status === 403 && !/rateLimit|quota/i.test(motivo)) throw new ErroGoogle(`Sem permissão nessa agenda. Compartilhe com ${chave()?.email} e escolha “Fazer alterações nos eventos”.`, 403);
  throw new ErroGoogle(`O Google não respondeu como esperado (${r.status}).`, r.status);
}
export async function testar(calendario: string) {
  const d = await google(calendario, "?maxResults=1");
  if (!["writer", "owner"].includes(d.accessRole)) throw new ErroGoogle(`A agenda está só para leitura. Compartilhe com ${chave()?.email} e escolha “Fazer alterações nos eventos”.`, 403);
}

const doisDigitos = (n: number) => String(n).padStart(2, "0");
/** Fim no relógio local, sem fuso: visita que passa da meia-noite cai no dia seguinte. */
function fim(data: string, hora: string, minutos: number): string {
  const d = new Date(Date.parse(`${data}T${hora.slice(0, 5)}:00Z`) + minutos * 60_000);
  return `${d.toISOString().slice(0, 10)}T${doisDigitos(d.getUTCHours())}:${doisDigitos(d.getUTCMinutes())}:00`;
}
export function evento(v: Qualquer, cliente: Qualquer, imovel: Qualquer, zona: string, site = "", segmento = "imobiliario") {
  const nome = segmento === "juridico" ? "consulta" : "visita";
  return {
    status: "confirmed",
    summary: `${v.status === "A confirmar" ? `A confirmar: ${nome}` : nome[0].toUpperCase() + nome.slice(1)} ${cliente?.nome ?? "cliente"}${imovel?.codigo ? ` · cód. ${imovel.codigo}` : ""}`,
    location: [imovel?.crm?.address, imovel?.bairro, imovel?.cidade].filter(Boolean).join(", "),
    description: [
      imovel?.titulo,
      mapaDe(imovel?.crm) && `Mapa: ${mapaDe(imovel?.crm)}`,
      cliente?.telefone && `WhatsApp: ${cliente.telefone}`,
      imovel?.codigo && site && `${site.replace(/\/$/, "")}/imovel/${imovel.codigo}`,
      `Altere pelo ${segmento === "imobiliario" ? "CRM" : "Cotidiana Atende"}: mudanças feitas aqui não voltam para lá.`,
    ].filter(Boolean).join("\n"),
    start: { dateTime: `${v.data}T${v.hora.slice(0, 5)}:00`, timeZone: zona },
    end: { dateTime: fim(v.data, v.hora, v.duracao || 60), timeZone: zona },
  };
}
export function eventoLembrete(l: Qualquer, cliente: Qualquer, _imovel: Qualquer, zona: string) {
  return {
    status: "confirmed",
    summary: `⏰ ${l.texto.slice(0, 200)}`,
    location: "",
    description: [cliente && `Cliente: ${cliente.nome}${cliente.telefone ? `, ${cliente.telefone}` : ""}`, l.mensagem && `Mensagem pronta: ${l.mensagem}`, "Lembrete pedido à assistente. Para mudar ou apagar, fale com ela."].filter(Boolean).join("\n"),
    start: { dateTime: `${l.data}T${l.hora.slice(0, 5)}:00`, timeZone: zona },
    end: { dateTime: fim(l.data, l.hora, 15), timeZone: zona },
  };
}
export function eventoPessoal(l: Qualquer, _cliente: Qualquer, _imovel: Qualquer, zona: string) {
  return {
    status: "confirmed",
    summary: `${({ conta: "💳", compromisso: "📌" } as Record<string, string>)[l.tipo] ?? "⏰"} ${l.texto.slice(0, 200)}`,
    location: l.local ?? "",
    description: [l.valor && `Valor: ${Number(l.valor).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}`, l.estado === "feito" && (l.tipo === "conta" ? "Pago" : "Concluído"), "Para mudar ou apagar, fale com a secretária pessoal."].filter(Boolean).join("\n"),
    start: { dateTime: `${l.data}T${l.hora.slice(0, 5)}:00`, timeZone: zona },
    end: { dateTime: fim(l.data, l.hora, l.duracao), timeZone: zona },
  };
}
// O id da visita serve de id do evento: repetir o envio nunca duplica
const idDo = (visita: string) => visita.replace(/-/g, "");

export async function sincronizar(db: SupabaseClient, conta: Qualquer) {
  const empresa_id = conta.empresa_id, cal = conta.calendario;
  const ontem = new Date(Date.now() - 86400_000).toISOString().slice(0, 10);
  const [visitas, lembretes, pessoais, enviados, config, empresa] = await Promise.all([
    db.from("crm_visitas").select("id, data, hora, duracao, status, cliente_id, imovel_id").eq("empresa_id", empresa_id).limit(5000),
    db.from("crm_lembretes").select("id, texto, mensagem, data, hora, cancelado, cliente_id").eq("empresa_id", empresa_id).limit(5000),
    db.from("pessoal_itens").select("id, tipo, texto, local, valor, data, hora, duracao, estado").eq("empresa_id", empresa_id).limit(5000),
    db.from("agenda_google_eventos").select("visita_id, enviado").eq("empresa_id", empresa_id).limit(5000),
    db.from("crm_config").select("dados").eq("empresa_id", empresa_id).maybeSingle(),
    db.from("empresas").select("config, segmento").eq("id", empresa_id).maybeSingle(),
  ]);
  // Leitura com falha não pode parecer "não há visitas" e apagar tudo do Google
  const falhou = visitas.error ?? lembretes.error ?? pessoais.error ?? enviados.error;
  if (falhou) throw falhou;
  const todas = new Map([
    ...((visitas.data ?? []) as Qualquer[]),
    ...((lembretes.data ?? []) as Qualquer[]).map((l) => ({ ...l, lembrete: true, duracao: 15, status: l.cancelado ? "Cancelada" : "Confirmada" })),
    ...((pessoais.data ?? []) as Qualquer[]).map((l) => ({ ...l, pessoal: true, duracao: l.tipo === "compromisso" ? l.duracao : 15, status: l.estado === "cancelado" ? "Cancelada" : "Confirmada" })),
  ].map((v) => [v.id, v]));
  const antes = new Map(((enviados.data ?? []) as Qualquer[]).map((e) => [e.visita_id, e.enviado]));

  for (const id of antes.keys()) {
    if (todas.has(id) && todas.get(id).status !== "Cancelada") continue;
    await google(cal, `/${idDo(id)}`, "DELETE").catch((e) => {
      if (![404, 410].includes(e?.status)) throw e;
    });
    await db.from("agenda_google_eventos").delete().eq("visita_id", id);
  }
  const valem = [...todas.values()].filter((v) => v.status !== "Cancelada" && v.data >= ontem);
  if (!valem.length) return;
  const unicos = (campo: string) => [...new Set(valem.map((v) => v[campo]).filter(Boolean))];
  const [clientes, imoveis] = await Promise.all([
    db.from("crm_clientes").select("id, nome, telefone").in("id", unicos("cliente_id")),
    db.from("imoveis").select("id, codigo, titulo, bairro, cidade, crm").in("id", unicos("imovel_id")),
  ]);
  if (clientes.error || imoveis.error) throw clientes.error ?? imoveis.error;
  const de = (lista: Qualquer, id: string) => ((lista.data ?? []) as Qualquer[]).find((x) => x.id === id);
  const zona = (config.data?.dados as Qualquer)?.calendarSettings?.zone || "America/Campo_Grande";
  for (const v of valem) {
    const corpo = (v.pessoal ? eventoPessoal : v.lembrete ? eventoLembrete : evento)(v, de(clientes, v.cliente_id), de(imoveis, v.imovel_id), zona, (empresa.data?.config as Qualquer)?.site, (empresa.data as Qualquer)?.segmento);
    const enviado = JSON.stringify(corpo);
    if (antes.get(v.id) === enviado) continue;
    const mudar = () => google(cal, `/${idDo(v.id)}`, "PATCH", corpo);
    const criar = () => google(cal, "", "POST", { id: idDo(v.id), ...corpo });
    const [primeiro, segundo, sinal] = antes.has(v.id) ? [mudar, criar, 404] : [criar, mudar, 409];
    await primeiro().catch((e) => {
      if (e?.status !== sinal) throw e;
      return segundo();
    });
    const { error } = await db.from("agenda_google_eventos").upsert({ visita_id: v.id, empresa_id, enviado }, { onConflict: "visita_id" });
    if (error) throw error;
  }
}

/** Sincroniza e guarda o resultado na conta. Avisa uma vez quando o Google passa a recusar. */
export async function sincronizarConta(db: SupabaseClient, conta: Qualquer): Promise<string | null> {
  let erro: string | null = null, definitivo = false;
  try {
    await sincronizar(db, conta);
  } catch (e) {
    console.error("agenda google", conta.empresa_id, e);
    erro = e instanceof ErroGoogle ? e.message : "Não consegui atualizar o Google Agenda agora. Tento de novo em 15 minutos.";
    definitivo = e instanceof ErroGoogle && [400, 401, 403, 404].includes(e.status);
  }
  await db.from("agenda_google_contas").update({ erro, ...(erro ? {} : { sincronizado_em: new Date().toISOString() }) }).eq("empresa_id", conta.empresa_id);
  if (erro && definitivo && !conta.erro) {
    await avisar(db, conta.empresa_id, { titulo: "Google Agenda parou de receber as visitas", texto: erro });
  }
  return erro;
}
export async function sincronizarTudo(db: SupabaseClient) {
  if (!chave()) return;
  const { data, error } = await db.from("agenda_google_contas").select("empresa_id, calendario, erro");
  if (error) throw error;
  for (const conta of (data ?? []) as Qualquer[]) await sincronizarConta(db, conta);
}
