// Traz as mensagens novas do Direct para o mesmo atendimento do WhatsApp.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { completarFicha, iaDisponivel, iaLiberada, iaLigada, passouDoLimite } from "../_shared/agente.ts";
import { avisar } from "../_shared/avisos.ts";
import { respondeuPergunta } from "../_shared/pergunta.ts";
import { assinar, comoRecebida, type Conta, conversasRecentes, fotoDoPerfil, type MensagemIG, perfil, renovarToken } from "../_shared/instagram.ts";
import { tokenRecusado } from "../_shared/whatsapp.ts";
import { processarMensagem, respostaPendente } from "../whatsapp-webhook/handler.ts";

// deno-lint-ignore no-explicit-any
type Qualquer = any;
const DIA = 24 * 60 * 60 * 1000;
const MINUTO = 60 * 1000;
const FOLGA = 3 * 60 * 1000; // relê os últimos minutos: a Meta pode demorar a listar

export async function sincronizarTudo(db: SupabaseClient) {
  const { data: canais } = await db.from("canais_whatsapp")
    .select("id, empresa_id, phone_number_id, waba_id, numero_exibicao, criado_em, conectado_em, sincronizado_em, erro, assinatura, empresas(nome, segmento, config)")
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
  await retomarParadas(db).catch((e) => console.error("Retomar", e));
  await completarFichas(db).catch((e) => console.error("Fichas", e));
}

/**
 * Rede de segurança: se o servidor caiu no meio de uma resposta, a mensagem do
 * cliente ficaria parada. Procura as que esperam há mais de 90 segundos e responde.
 */
async function retomarParadas(db: SupabaseClient) {
  const { data, error } = await db.from("conversas")
    .select("id, empresa_id, canal_id, contato_id, status, fluxo_estado, robo_ocupado_ate, empresas(config)")
    .eq("status", "bot")
    .gt("ultima_entrada_em", new Date(Date.now() - 60 * MINUTO).toISOString())
    .lt("ultima_entrada_em", new Date(Date.now() - 1.5 * MINUTO).toISOString());
  if (error) throw error;
  await Promise.all(((data ?? []) as Qualquer[]).map(async (c) => {
    if (c.robo_ocupado_ate && Date.parse(c.robo_ocupado_ate) > Date.now()) return; // respondendo agora
    if (!iaLigada(c.empresas) || !(await iaLiberada(db, c.empresa_id))) return;
    await (await respostaPendente(db, c, true))?.();
  }));
}

/**
 * Quando a conversa para por 3 minutos, relê tudo e completa a ficha: pega o que
 * o robô deixou passar e o que o cliente contou direto ao corretor. Só em conversa
 * que o robô já atendeu, para não ler conversa particular.
 */
async function completarFichas(db: SupabaseClient) {
  if (!iaDisponivel()) return;
  const { data, error } = await db.from("conversas")
    .select("id, empresa_id, fluxo_estado, ultima_entrada_em, ficha_lida_em, contatos(id, nome, wa_id), empresas(id, nome, segmento, config)")
    .gt("ultima_entrada_em", new Date(Date.now() - DIA).toISOString())
    .lt("ultima_entrada_em", new Date(Date.now() - 3 * MINUTO).toISOString());
  if (error) throw error;
  const pendentes = ((data ?? []) as Qualquer[]).filter((k) =>
    k.empresas?.segmento === "imobiliario" && k.fluxo_estado?.ia && iaLigada(k.empresas) && (!k.ficha_lida_em || Date.parse(k.ficha_lida_em) < Date.parse(k.ultima_entrada_em))
  ).slice(0, 3);
  await Promise.all(pendentes.map(async (k) => {
    const c = { db, empresa: k.empresas, contato: k.contatos, conversaId: k.id };
    if (!(await iaLiberada(db, k.empresa_id)) || (await passouDoLimite(c))) return;
    // Marca antes de ler: se a leitura falhar, espera a próxima mensagem em vez de repetir sem parar
    const marcar = db.from("conversas").update({ ficha_lida_em: k.ultima_entrada_em }).eq("id", k.id);
    const { data: minha } = await (k.ficha_lida_em ? marcar.eq("ficha_lida_em", k.ficha_lida_em) : marcar.is("ficha_lida_em", null)).select("id");
    if (minha?.length) await completarFicha(c).catch((e) => console.error("Ficha", k.id, e));
  }));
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
  if (!canal.assinatura) {
    const assinatura = await assinar(token, conta.id).then(() => "ok", (e) => String(e?.message ?? e).slice(0, 300));
    await db.from("canais_whatsapp").update({ assinatura }).eq("id", canal.id);
  }
  const { conversas, falhas } = await conversasRecentes(token, desde, conta);

  const empresa = canal.empresas as Qualquer;
  const robo = empresa?.config?.ia?.instagram === true && iaLigada(empresa) && (await iaLiberada(db, canal.empresa_id));
  const entradas: Promise<void>[] = [];
  for (const msgs of conversas) {
    const novas = msgs.filter((m) => m.quando > conectado);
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
    for (const m of novas.filter((x) => x.minha && x.quando < inicio - 45000)) await registrarMinha(db, canal, m);
  }
  // Se alguma conversa falhou, relê do mesmo ponto por até 10 minutos antes de desistir dela
  const avanca = !falhas.length || inicio - desde > 10 * MINUTO;
  if (falhas.length && avanca) {
    await db.from("webhook_eventos").insert({ corpo: { origem: "instagram", conversas: falhas.length }, erro: falhas[0].slice(0, 500) });
  }
  await db.from("canais_whatsapp")
    .update({ erro: null, ...(avanca ? { sincronizado_em: new Date(inicio).toISOString() } : {}) }).eq("id", canal.id);

  if (inicio - Date.parse(segredo.atualizado_em) > 7 * DIA) {
    const novo = await renovarToken(token);
    if (novo) await db.from("canais_segredos").update({ access_token: novo, atualizado_em: new Date().toISOString() }).eq("canal_id", canal.id);
  }
  await Promise.all(entradas);
  await atualizarFotos(db, canal.empresa_id, token).catch((e) => console.error("Fotos", e));
}

/** Guarda uma cópia da foto de perfil, porque o link da Meta vence em poucos dias. Poucas por vez, e confere de novo a cada 15 dias. */
async function atualizarFotos(db: SupabaseClient, empresaId: string, token: string) {
  const { data, error } = await db.from("contatos").select("id, wa_id, foto").eq("empresa_id", empresaId).eq("interno", false)
    .ilike("wa_id", "ig:%").lt("foto_vence", new Date().toISOString()).order("foto_vence").limit(5);
  if (error) throw error;
  await Promise.all((data ?? []).map(async (c) => {
    const vence = (dias: number) => new Date(Date.now() + dias * DIA).toISOString();
    // Marca antes de buscar: se a foto falhar, tenta amanhã em vez de repetir a cada leitura
    await db.from("contatos").update({ foto_vence: vence(1) }).eq("id", c.id);
    try {
      const f = await fotoDoPerfil(c.wa_id, token);
      const caminho = `${empresaId}/${c.id}.jpg`;
      const perfis = db.storage.from("perfis");
      const { error } = f ? await perfis.upload(caminho, f.bytes, { contentType: f.tipo, upsert: true }) : c.foto ? await perfis.remove([c.foto]) : { error: null };
      if (error) throw error;
      await db.from("contatos").update({ foto: f ? caminho : null, foto_vence: vence(15) }).eq("id", c.id);
    } catch (e) {
      console.error("Foto", c.id, String((e as Error)?.message ?? e));
    }
  }));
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
  // Cartão do anúncio que o próprio Instagram manda em nome da conta: vem sem texto nem mídia. Não é o corretor assumindo
  if (m.formato === "arquivo" && !m.texto) return;
  const { data: contato } = await db.from("contatos").select("id").eq("empresa_id", canal.empresa_id).eq("wa_id", m.outro.id).maybeSingle();
  if (!contato) return;
  const { data: conversa } = await db.from("conversas").select("id, status, fluxo_estado, ultima_mensagem_em")
    .eq("contato_id", contato.id).eq("canal_id", canal.id).neq("status", "encerrada").maybeSingle();
  if (!conversa) return;
  const { data: saidas } = await db.from("mensagens").select("texto, tipo, wa_message_id, criado_em")
    .eq("conversa_id", conversa.id).eq("direcao", "saida").order("criado_em", { ascending: false }).limit(60);
  // O que saiu daqui volta na leitura: reconhece pelo id ou pelo texto (mensagens longas são divididas)
  const meu = simples(m.texto);
  const daqui = (s: Qualquer) =>
    s.wa_message_id === m.id ||
    (meu
      ? (meu.length < 20 ? simples(s.texto ?? "") === meu : simples(s.texto ?? "").includes(meu))
      : m.formato === "image" && s.tipo === "image" && Math.abs(Date.parse(s.criado_em) - m.quando) < 5 * MINUTO);
  if ((saidas ?? []).some(daqui)) return;
  const nomes: Record<string, string> = { image: "foto", video: "vídeo", audio: "áudio" };
  const texto = m.texto || `[${nomes[m.formato] ?? "arquivo"} enviado pelo Instagram]`.replace("foto enviado", "foto enviada");
  const quando = new Date(m.quando).toISOString();
  const { data: nova } = await db.from("mensagens").upsert({
    empresa_id: canal.empresa_id,
    conversa_id: conversa.id,
    direcao: "saida",
    autor: "atendente",
    tipo: "texto",
    texto,
    wa_message_id: m.id,
    status: "enviada",
    criado_em: quando,
  }, { onConflict: "wa_message_id", ignoreDuplicates: true }).select("id");
  if (!nova?.length) return;
  const segue = respondeuPergunta(conversa); // só respondeu a uma dúvida do robô, que continua a conversa
  await db.from("conversas").update({
    ...(segue ? { fluxo_estado: segue } : { status: "humano" }),
    ...(quando > (conversa.ultima_mensagem_em ?? "") ? { ultima_mensagem: texto.slice(0, 200), ultima_mensagem_em: quando } : {}),
  }).eq("id", conversa.id);
}
