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
