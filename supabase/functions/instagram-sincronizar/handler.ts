// Traz as mensagens novas do Direct para o mesmo atendimento do WhatsApp.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { iaLiberada, iaLigada } from "../_shared/agente.ts";
import { avisar } from "../_shared/avisos.ts";
import { comoRecebida, type Conta, conversasRecentes, type MensagemIG, perfil, renovarToken } from "../_shared/instagram.ts";
import { tokenRecusado } from "../_shared/whatsapp.ts";
import { processarMensagem } from "../whatsapp-webhook/handler.ts";

// deno-lint-ignore no-explicit-any
type Qualquer = any;
const DIA = 24 * 60 * 60 * 1000;
const FOLGA = 3 * 60 * 1000; // relê os últimos minutos: a Meta pode demorar a listar

export async function sincronizarTudo(db: SupabaseClient) {
  const { data: canais } = await db.from("canais_whatsapp")
    .select("id, empresa_id, phone_number_id, waba_id, numero_exibicao, criado_em, conectado_em, sincronizado_em, erro, empresas(nome, segmento, config)")
    .eq("tipo", "instagram").eq("ativo", true);
  await Promise.all((canais ?? []).map((c) =>
    sincronizar(db, c).catch(async (e) => {
      console.error("Instagram", c.id, e);
      if (!tokenRecusado(e) || c.erro) return;
      await db.from("canais_whatsapp").update({ erro: String(e.message) }).eq("id", c.id);
      await avisar(db, c.empresa_id, {
        titulo: "⚠️ Instagram desconectado",
        texto: "O Instagram recusou o acesso. Gere um novo token e cole no CRM, em Integrações.",
      });
    })
  ));
}

export async function sincronizar(db: SupabaseClient, canal: Qualquer) {
  const inicio = Date.now();
  const { data: segredo } = await db.from("canais_segredos").select("access_token, atualizado_em").eq("canal_id", canal.id).maybeSingle();
  if (!segredo) return;
  const token: string = segredo.access_token;
  const conta: Conta = {
    id: canal.phone_number_id,
    idApp: canal.waba_id,
    usuario: (canal.numero_exibicao ?? "").replace(/^@/, ""),
    nome: "",
  };
  const conectado = Date.parse(canal.conectado_em ?? canal.criado_em);
  const desde = Math.max(conectado, Date.parse(canal.sincronizado_em ?? canal.conectado_em ?? canal.criado_em) - FOLGA);
  const conversas = await conversasRecentes(token, desde, conta);

  const empresa = canal.empresas as Qualquer;
  const robo = empresa?.config?.ia?.instagram === true && iaLigada(empresa) && (await iaLiberada(db, canal.empresa_id));
  const entradas: Promise<void>[] = [];
  for (const msgs of conversas) {
    const novas = msgs.filter((m) => m.quando > conectado && m.quando > inicio - DIA);
    const recebidas = novas.filter((m) => !m.minha);
    if (recebidas.length) {
      // Quem já conversava antes da conexão fica com o corretor: pode ser amigo ou negócio em andamento
      const antigo = msgs.some((m) => m.quando <= conectado);
      const nome = await garantirContato(db, canal.empresa_id, recebidas[0], token);
      for (const m of recebidas) {
        entradas.push(
          processarMensagem(db, comoRecebida(m, canal.phone_number_id, nome), robo && !antigo ? "bot" : "aguardando")
            .catch(async (e) => {
              console.error("Instagram", e);
              await db.from("webhook_eventos").insert({ corpo: { origem: "instagram", mensagem: m.id }, erro: String(e?.stack ?? e) });
            }),
        );
      }
    }
    for (const m of novas.filter((x) => x.minha && x.texto && x.quando < inicio - 45000)) await registrarMinha(db, canal, m);
  }
  await db.from("canais_whatsapp").update({ sincronizado_em: new Date(inicio).toISOString(), erro: null }).eq("id", canal.id);

  if (inicio - Date.parse(segredo.atualizado_em) > 7 * DIA) {
    const novo = await renovarToken(token);
    if (novo) await db.from("canais_segredos").update({ access_token: novo, atualizado_em: new Date().toISOString() }).eq("canal_id", canal.id);
  }
  await Promise.all(entradas);
}

async function garantirContato(db: SupabaseClient, empresaId: string, m: MensagemIG, token: string): Promise<string | undefined> {
  const { data } = await db.from("contatos").select("id, nome").eq("empresa_id", empresaId).eq("wa_id", m.outro.id).maybeSingle();
  if (data) return data.nome ?? undefined;
  const p = await perfil(m.outro.id, token);
  const usuario = p?.usuario || m.outro.usuario;
  const nome = p?.nome || (usuario ? "@" + usuario : "Cliente do Instagram");
  await db.from("contatos").upsert(
    { empresa_id: empresaId, wa_id: m.outro.id, nome, dados: usuario ? { instagram: usuario } : {} },
    { onConflict: "empresa_id,wa_id" },
  );
  return nome;
}

const simples = (s: string) => s.replace(/[*\s]+/g, "").toLowerCase();
/** Resposta dada direto no aplicativo do Instagram: entra no histórico e o robô sai da conversa. */
async function registrarMinha(db: SupabaseClient, canal: Qualquer, m: MensagemIG) {
  const { data: contato } = await db.from("contatos").select("id").eq("empresa_id", canal.empresa_id).eq("wa_id", m.outro.id).maybeSingle();
  if (!contato) return;
  const { data: conversa } = await db.from("conversas").select("id, status, ultima_mensagem_em")
    .eq("contato_id", contato.id).eq("canal_id", canal.id).neq("status", "encerrada").maybeSingle();
  if (!conversa) return;
  const { data: saidas } = await db.from("mensagens").select("texto, wa_message_id")
    .eq("conversa_id", conversa.id).eq("direcao", "saida").order("criado_em", { ascending: false }).limit(60);
  // O que saiu daqui volta na leitura: reconhece pelo id ou pelo texto (mensagens longas são divididas)
  const meu = simples(m.texto);
  const daqui = (s: string) => (meu.length < 20 ? simples(s) === meu : simples(s).includes(meu));
  if ((saidas ?? []).some((s) => s.wa_message_id === m.id || daqui(s.texto ?? ""))) return;
  const quando = new Date(m.quando).toISOString();
  const { data: nova } = await db.from("mensagens").upsert({
    empresa_id: canal.empresa_id,
    conversa_id: conversa.id,
    direcao: "saida",
    autor: "atendente",
    tipo: "texto",
    texto: m.texto,
    wa_message_id: m.id,
    status: "enviada",
    criado_em: quando,
  }, { onConflict: "wa_message_id", ignoreDuplicates: true }).select("id");
  if (!nova?.length) return;
  await db.from("conversas").update({
    status: "humano",
    ...(quando > (conversa.ultima_mensagem_em ?? "") ? { ultima_mensagem: m.texto.slice(0, 200), ultima_mensagem_em: quando } : {}),
  }).eq("id", conversa.id);
}
