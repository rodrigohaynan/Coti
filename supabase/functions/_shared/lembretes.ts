// Lembretes do corretor: chegam na hora como aviso no celular e, se ele falou com a
// assistente nas últimas 24 horas (regra da Meta), também no WhatsApp dele.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { avisar } from "./avisos.ts";
import { enviar, payloadSaida } from "./whatsapp.ts";

// deno-lint-ignore no-explicit-any
type Qualquer = any;
export const JANELA = 24 * 3600_000 - 60_000;

/** Instante de um dia e hora no relógio local. */
export function instante(data: string, hora: string, zona: string): string {
  const suposto = Date.parse(`${data}T${hora.slice(0, 5)}:00Z`);
  const local = Date.parse(new Date(suposto).toLocaleString("sv-SE", { timeZone: zona }).replace(" ", "T") + "Z");
  return new Date(suposto - (local - suposto)).toISOString();
}
/** Abre o WhatsApp com a mensagem pronta para o cliente. Celular gravado sem o nono dígito ganha o 9. */
export function linkWhatsApp(telefone: unknown, texto: string): string | null {
  let d = String(telefone ?? "").replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  if (/^\d{2}[6-9]\d{7}$/.test(d)) d = d.slice(0, 2) + "9" + d.slice(2);
  return /^\d{10,11}$/.test(d) ? `https://wa.me/55${d}?text=${encodeURIComponent(texto)}` : null;
}

export async function avisarLembretes(db: SupabaseClient, agora = Date.now()) {
  const { data, error } = await db.from("crm_lembretes").select("*").is("avisado_em", null).eq("cancelado", false).lt("quando", new Date(agora + 1000).toISOString()).limit(20);
  if (error) throw error;
  for (const l of (data ?? []) as Qualquer[]) {
    // Marca primeiro: duas chamadas juntas não avisam duas vezes
    const { data: meu } = await db.from("crm_lembretes").update({ avisado_em: new Date(agora).toISOString() }).eq("id", l.id).is("avisado_em", null).select("id");
    if (!meu?.length) continue;
    await avisar(db, l.empresa_id, { titulo: "⏰ Lembrete", texto: l.texto, cliente: l.cliente_id ?? undefined });
    try {
      await noWhatsApp(db, l, agora);
    } catch (e) {
      console.error("lembrete", l.id, e);
    }
  }
}
async function noWhatsApp(db: SupabaseClient, l: Qualquer, agora: number) {
  if (!l.conversa_id) return;
  const { data: k } = await db.from("conversas").select("id, canal_id, contato_id, ultima_entrada_em").eq("id", l.conversa_id).maybeSingle();
  if (!k?.ultima_entrada_em || agora - Date.parse(k.ultima_entrada_em) > JANELA) return;
  let link = null;
  if (l.mensagem && l.cliente_id) {
    const { data: x } = await db.from("crm_clientes").select("telefone").eq("id", l.cliente_id).maybeSingle();
    link = linkWhatsApp(x?.telefone, l.mensagem);
  }
  const texto = `⏰ *Lembrete:* ${l.texto}${l.mensagem ? `\n\nMensagem pronta:\n${l.mensagem}` : ""}${link ? `\n\nToque para enviar: ${link}` : ""}`;
  await mandar(db, k, l.empresa_id, texto);
}

// ---------------------------------------------------------------------
// Compromissos, lembretes e contas pessoais
// ---------------------------------------------------------------------
/** Próximo aviso depois de `depois`. Marcado em cima da hora, avisa no próprio horário. Vazio quando já passou tudo. */
export function proximoAviso(l: { quando: string; avisos: number[] }, depois: number): string | null {
  const fim = Date.parse(l.quando), todos = l.avisos.map((m) => fim - m * 60_000).filter((t) => t > depois).sort((a, b) => a - b);
  const t = todos[0] ?? (fim > depois ? fim : null);
  return t === null ? null : new Date(t).toISOString();
}
/** Cria a próxima repetição, uma vez só. Devolve o dia dela. */
export async function seguir(db: SupabaseClient, l: Qualquer, zona: string, agora = Date.now()): Promise<string | null> {
  if (!l.repetir) return null;
  const { data: meu, error } = await db.from("pessoal_itens").update({ seguinte: true }).eq("id", l.id).eq("seguinte", false).select("id");
  if (error) throw error;
  if (!meu?.length) return null;
  const hora = String(l.hora).slice(0, 5), base = l.dia_base || Number(l.data.slice(8));
  let data = l.data as string, n = 0;
  do {
    n++;
    const [a, m, d] = l.data.split("-").map(Number);
    if (l.repetir === "diario" || l.repetir === "semanal") data = new Date(Date.UTC(a, m - 1, d + n * (l.repetir === "diario" ? 1 : 7))).toISOString().slice(0, 10);
    else {
      const mes = m - 1 + n * (l.repetir === "mensal" ? 1 : 12), ultimo = new Date(Date.UTC(a, mes + 1, 0)).getUTCDate();
      data = new Date(Date.UTC(a, mes, Math.min(base, ultimo))).toISOString().slice(0, 10);
    }
  } while (Date.parse(instante(data, hora, zona)) <= agora && n < 4000);
  const quando = instante(data, hora, zona);
  const { error: erro } = await db.from("pessoal_itens").insert({
    empresa_id: l.empresa_id, fone: l.fone ?? null, conversa_id: l.conversa_id, tipo: l.tipo, texto: l.texto, local: l.local, valor: l.valor, data, hora, duracao: l.duracao, quando,
    avisos: l.avisos, proximo: proximoAviso({ quando, avisos: l.avisos }, agora), repetir: l.repetir, dia_base: base, seguinte: false, estado: "aberto",
  });
  if (erro) throw erro;
  return data;
}
const NO_DIA = (iso: number, zona: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: zona });
export function textoDoAviso(l: Qualquer, agora: number, zona: string): { titulo: string; texto: string } {
  const falta = Math.round((Date.parse(l.quando) - agora) / 60_000), h = String(l.hora).slice(0, 5);
  const dias = Math.round((Date.parse(l.data) - Date.parse(NO_DIA(agora, zona))) / 86400_000);
  const valor = l.valor ? ` · ${Number(l.valor).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}` : "", onde = l.local ? ` · ${l.local}` : "";
  const dia = dias <= 0 ? "hoje" : dias === 1 ? "amanhã" : `em ${dias} dias`;
  if (l.tipo === "conta") return { titulo: `💳 Vence ${dia}`, texto: `${l.texto}${valor}` };
  if (falta < 2) return { titulo: l.tipo === "lembrete" ? "⏰ Lembrete" : "📌 Agora", texto: `${l.texto}${onde}` };
  const tempo = falta >= 1440 || (falta > 720 && dias > 0) ? dia.charAt(0).toUpperCase() + dia.slice(1) : falta >= 60 ? `Daqui a ${Math.round(falta / 60)} hora${Math.round(falta / 60) > 1 ? "s" : ""}` : `Daqui a ${falta} minutos`;
  return { titulo: `${l.tipo === "lembrete" ? "⏰" : "📌"} ${tempo}`, texto: `${l.texto}, ${dia.startsWith("em ") ? "" : `${dia} `}às ${h}${onde}` };
}
export async function avisarPessoais(db: SupabaseClient, agora = Date.now()) {
  const { data, error } = await db.from("pessoal_itens").select("*").eq("estado", "aberto").lt("proximo", new Date(agora + 1000).toISOString()).limit(20);
  if (error) throw error;
  for (const l of (data ?? []) as Qualquer[]) {
    try {
      const proximo = proximoAviso(l, agora + 1000);
      // Marca primeiro: duas chamadas juntas não avisam duas vezes
      const { data: meu } = await db.from("pessoal_itens").update({ proximo }).eq("id", l.id).eq("proximo", l.proximo).eq("estado", "aberto").select("id");
      if (!meu?.length) continue;
      const { data: config } = await db.from("crm_config").select("dados").eq("empresa_id", l.empresa_id).maybeSingle();
      const zona = (config?.dados as Qualquer)?.calendarSettings?.zone || "America/Campo_Grande";
      const a = textoDoAviso(l, agora, zona);
      if (!proximo) await seguir(db, l, zona, agora);
      // O aviso no celular vai para todos os aparelhos da empresa: com mais de uma pessoa no painel, o que é pessoal fica só no WhatsApp
      const { data: membros } = await db.from("membros").select("user_id").eq("empresa_id", l.empresa_id).limit(2);
      if ((membros?.length ?? 0) < 2) await avisar(db, l.empresa_id, a);
      if (!l.conversa_id) continue;
      const { data: k } = await db.from("conversas").select("id, canal_id, contato_id, ultima_entrada_em").eq("id", l.conversa_id).maybeSingle();
      if (k?.ultima_entrada_em && agora - Date.parse(k.ultima_entrada_em) <= JANELA) await mandar(db, k, l.empresa_id, `*${a.titulo}:* ${a.texto}`);
    } catch (e) {
      console.error("aviso pessoal", l.id, e);
    }
  }
}

/** Envia texto por uma conversa do robô e grava no histórico. Devolve o erro da Meta, se houver. */
export async function mandar(db: SupabaseClient, conversa: Qualquer, empresa_id: string, texto: string): Promise<string | null> {
  const [{ data: canal }, { data: contato }, { data: segredo }] = await Promise.all([
    db.from("canais_whatsapp").select("phone_number_id, ativo").eq("id", conversa.canal_id).maybeSingle(),
    db.from("contatos").select("wa_id").eq("id", conversa.contato_id).maybeSingle(),
    db.from("canais_segredos").select("access_token").eq("canal_id", conversa.canal_id).maybeSingle(),
  ]);
  if (!canal?.ativo || !contato || !segredo) return "O número dessa conversa não está mais ligado ao robô.";
  const payload = payloadSaida(contato.wa_id, { tipo: "texto", texto });
  let wamid: string | null = null, erro: string | null = null;
  try {
    wamid = await enviar(canal.phone_number_id, segredo.access_token, payload);
  } catch (e) {
    erro = String((e as Error)?.message ?? e);
  }
  await db.from("mensagens").insert({
    empresa_id, conversa_id: conversa.id, direcao: "saida", autor: "bot", tipo: "texto", texto, conteudo: payload, wa_message_id: wamid, status: erro ? "falhou" : "enviada", erro,
  });
  if (!erro) await db.from("conversas").update({ ultima_mensagem: texto.slice(0, 200), ultima_mensagem_em: new Date().toISOString() }).eq("id", conversa.id);
  return erro;
}
