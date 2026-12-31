// =====================================================================
// Liga o atendente com IA à conversa do WhatsApp: junta mensagens
// seguidas, monta o histórico (com áudio, foto e PDF) e envia a resposta.
// =====================================================================
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import {
  atender,
  type Contexto,
  emBase64,
  ErroIA,
  passarAoCorretor,
  passouDoLimite,
  type Resposta,
  transcrever,
  type Turno,
} from "./agente.ts";
import { avisar } from "./avisos.ts";
import { obedecer } from "./secretaria.ts";
import type { Pessoa } from "./pessoas.ts";
import { atendenteDe, oficioDe, quemAssume } from "./segmentos.ts";
import { nomeDoImovel } from "./nomes.ts";
import { conversasRecentes, ehInstagram, semCartoes } from "./instagram.ts";
import { baixarMidia, type MensagemRecebida, payloadDocumento, payloadImagem, payloadSaida, subirPdf } from "./whatsapp.ts";

// deno-lint-ignore no-explicit-any
type Qualquer = any;
type Enviar = (payload: Record<string, unknown>, texto: string, tipo: string, semPausa?: boolean) => Promise<boolean>; // false = a Meta recusou
interface Entrada {
  db: SupabaseClient;
  empresa: Contexto["empresa"];
  contato: { id: string; nome: string | null };
  conversa: Qualquer;
  mensagemId: string;
  ev: MensagemRecebida;
  token: string;
  enviarSaida: Enviar;
  /** Quem escreve é da empresa: a assistente trabalha para a pessoa em vez de atender */
  secretaria?: Pessoa | null;
}

const FOTOS = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const MB = 1024 * 1024;
const HISTORICO = 40;
const dormir = (ms: number) =>
  new Promise((ok) => setTimeout(ok, ms * Number(Deno.env.get("WA_ATRASO_DIGITANDO") ?? "1")));

/** Devolve false quando a IA não pôde atender e o roteiro fixo deve seguir. */
export async function atenderComIA(e: Entrada): Promise<boolean> {
  const { db, ev, conversa } = e;
  if (["reaction", "system", "unsupported"].includes(ev.formato)) return true;
  if (ev.formato === "audio") await ouvir(e);

  // Espera o cliente terminar de escrever: só a última mensagem gera resposta
  await dormir(Number(Deno.env.get("IA_ESPERA_MS") ?? "6000"));
  if (!(await souAUltima(e))) return true;

  let vez = false;
  for (let i = 0; i < 25 && !vez; i++) {
    const { data, error } = await db.rpc("ocupar_robo", { p_conversa: conversa.id, p_segundos: 120 });
    if (error) throw error;
    vez = data === true;
    if (!vez) await dormir(2000);
  }
  if (!vez) return true;

  const ctx: Contexto = {
    db,
    empresa: e.empresa,
    contato: { id: e.contato.id, nome: e.contato.nome, wa_id: ev.wa_id },
    conversaId: conversa.id,
    enviarPronta: (payload, texto, tipo) => e.enviarSaida(payload, texto, tipo),
    enviarPdf: async (bytes, nome) => {
      if (ehInstagram(ev.wa_id)) return false; // o Direct não recebe documento
      try {
        const id = await subirPdf(ev.phone_number_id, e.token, bytes, nome);
        return await e.enviarSaida(payloadDocumento(ev.wa_id, id, nome), `📄 ${nome}`, "document", true);
      } catch (erro) {
        console.error("PDF", erro);
        return false;
      }
    },
    enviarImovel: async (imovel, fotos, ficha) => {
      const soTexto = () => e.enviarSaida(payloadSaida(ev.wa_id, { tipo: "texto", texto: ficha }), ficha, "texto");
      if (!fotos.length) return { fotos: 0, ficha: await soTexto() };
      // A ficha vai na legenda da primeira foto. Se a foto for recusada, vai em texto.
      const capa = await e.enviarSaida(payloadImagem(ev.wa_id, fotos[0], ficha), ficha, "image");
      const entregue = { fotos: capa ? 1 : 0, ficha: capa || (await soTexto()) };
      for (const f of entregue.ficha ? fotos.slice(1) : []) {
        if (await e.enviarSaida(payloadImagem(ev.wa_id, f), `📷 Foto: ${nomeDoImovel(imovel)}`, "image", true)) entregue.fotos++;
      }
      if (!entregue.fotos) {
        await avisar(db, e.empresa.id, {
          titulo: `📷 Mande as fotos a ${e.contato.nome ?? "um cliente"}`,
          texto: `A Meta recusou as fotos do imóvel cód. ${imovel.codigo}.`,
        });
      }
      return entregue;
    },
  };
  try {
    if (!(await souAUltima(e)) || !(await roboAtivo(e)) || (await jaRetomada(e))) return true;
    let r: Resposta;
    try {
      if (await passouDoLimite(ctx)) throw new ErroIA("Limite diário de respostas da IA atingido");
      r = e.secretaria
        ? await obedecer({ ...ctx, conversa, mensagemId: e.mensagemId, token: e.token, pessoa: e.secretaria }, await historico(e, conversa.fluxo_estado?.secretaria?.desde), oficioDe(e.empresa.segmento, e.secretaria.funcao))
        : await atender(ctx, await historico(e), atendenteDe(e.empresa.segmento));
    } catch (erro) {
      console.error("IA", erro);
      await db.from("webhook_eventos").insert({ corpo: { origem: "ia", conversa: conversa.id }, erro: String(erro) });
      if (e.secretaria) {
        const t = /Limite diário/.test(String(erro)) ? "Cheguei ao limite de respostas de hoje. Amanhã volto, ou aumente o limite no CRM." : "Não consegui fazer isso agora. Pode repetir daqui a pouco?";
        await e.enviarSaida(payloadSaida(ev.wa_id, { tipo: "texto", texto: t }), t, "texto");
        return true;
      }
      if (!conversa.fluxo_estado?.ia) return false; // começo de conversa: o roteiro fixo dá conta
      await passarAoCorretor(ctx, "A assistente não conseguiu responder à última mensagem. Continue o atendimento.", "Falha na IA");
      const aviso = `Recebi sua mensagem! Vou pedir para ${quemAssume(e.empresa.segmento)} continuar com você por aqui.`;
      await e.enviarSaida(payloadSaida(ev.wa_id, { tipo: "texto", texto: aviso }), aviso, "texto");
      await mudarStatus(e, "aguardando");
      return true;
    }
    // Chegou mais coisa enquanto pensava: quem responde é a mensagem nova, com tudo junto
    if (!r.alterou && (!(await souAUltima(e)) || (await chegouMaisNoDirect(e)))) return true;
    if (!(await roboAtivo(e))) return true; // o corretor assumiu no meio
    for (const t of r.textos) await e.enviarSaida(payloadSaida(ev.wa_id, { tipo: "texto", texto: t }), t, "texto");
    if (r.transferir || r.encerrar) await mudarStatus(e, r.transferir ? "aguardando" : "encerrada");
    return true;
  } finally {
    await db.from("conversas").update({ robo_ocupado_ate: null }).eq("id", conversa.id);
  }
}

async function mudarStatus(e: Entrada, status: string) {
  await e.db.from("conversas").update({ status }).eq("id", e.conversa.id).eq("status", "bot");
}
async function roboAtivo(e: Entrada): Promise<boolean> {
  const { data } = await e.db.from("conversas").select("status, fluxo_estado").eq("id", e.conversa.id).maybeSingle();
  if (data?.status !== "bot") return false;
  e.conversa.fluxo_estado = data.fluxo_estado;
  return true;
}
/** Mensagem retomada pela rede de segurança enquanto a resposta original ainda andava: só uma vale. */
async function jaRetomada(e: Entrada): Promise<boolean> {
  if (e.conversa.fluxo_estado?.retomada !== e.mensagemId) return false;
  const { data } = await e.db.from("mensagens").select("direcao")
    .eq("conversa_id", e.conversa.id).order("criado_em", { ascending: false }).limit(1);
  return data?.[0]?.direcao === "saida";
}
async function souAUltima(e: Entrada): Promise<boolean> {
  const { data } = await e.db.from("mensagens").select("id, criado_em, tipo")
    .eq("conversa_id", e.conversa.id).eq("direcao", "entrada").neq("tipo", "reaction")
    .order("criado_em", { ascending: false }).order("id", { ascending: false }).limit(1);
  return !data?.length || data[0].id === e.mensagemId;
}

/** O Direct é lido de tempos em tempos: confere na Meta se o cliente escreveu algo que ainda não chegou aqui. */
async function chegouMaisNoDirect(e: Entrada): Promise<boolean> {
  if (!ehInstagram(e.ev.wa_id)) return false;
  try {
    const { data: canal } = await e.db.from("canais_whatsapp").select("phone_number_id, waba_id, numero_exibicao").eq("phone_number_id", e.ev.phone_number_id).maybeSingle();
    if (!canal) return false;
    const desde = Math.floor(e.ev.timestamp * 1000);
    const conta = { id: canal.phone_number_id, idApp: canal.waba_id, usuario: (canal.numero_exibicao ?? "").replace(/^@/, ""), nome: "" };
    const lida = await Promise.race([conversasRecentes(e.token, desde, conta), dormir(8000).then(() => null)]);
    const novas = (lida?.conversas ?? []).flat().filter((m) => !m.minha && m.outro.id === e.ev.wa_id && m.quando >= desde && m.id !== e.ev.wa_message_id);
    if (!novas.length) return false;
    const { data } = await e.db.from("mensagens").select("wa_message_id").in("wa_message_id", novas.map((m) => m.id));
    const aqui = new Set(((data ?? []) as Qualquer[]).map((m) => m.wa_message_id));
    return novas.some((m) => !aqui.has(m.id)); // a próxima leitura traz a mensagem e responde tudo junto
  } catch (erro) {
    console.error("Direct", erro);
    return false;
  }
}

async function ouvir(e: Entrada) {
  try {
    const r = e.ev.midia_id ? await baixarMidia(e.ev.midia_id, e.token) : null;
    if (!r?.ok) return;
    const audio = new Uint8Array(await r.arrayBuffer());
    if (audio.length > 20 * MB) return;
    const texto = await transcrever(audio, (r.headers.get("content-type") ?? "audio/ogg").split(";")[0]);
    if (texto) await e.db.from("mensagens").update({ texto: `🎤 ${texto}` }).eq("id", e.mensagemId);
  } catch (erro) {
    console.error("Áudio", erro);
  }
}

const SEM_LEITURA: Record<string, string> = {
  audio: "[o cliente mandou um áudio que não pôde ser ouvido: peça, com gentileza, para ele escrever]",
  video: "[o cliente mandou um vídeo, que você não consegue ver: pergunte do que se trata]",
  sticker: "[figurinha]",
  contacts: "[o cliente mandou um contato]",
};

async function historico(e: Entrada, desde = "2000-01-01"): Promise<Turno[]> {
  const { data, error } = await e.db.from("mensagens").select("id, direcao, tipo, texto, conteudo, status, criado_em")
    .eq("conversa_id", e.conversa.id).gt("criado_em", desde).order("criado_em", { ascending: false }).order("id", { ascending: false })
    .limit(HISTORICO);
  if (error) throw error;
  let arquivos = 3; // fotos e PDFs só da última leva do cliente, para não encarecer
  let novas = true;
  const turnos: Turno[] = [];
  for (const m of semCartoes((data ?? []) as Qualquer[])) {
    if (m.direcao === "saida") {
      novas = false;
      if (m.status !== "falhou" && m.texto) turnos.push({ role: "assistant", content: [{ type: "text", text: m.texto }] });
      continue;
    }
    if (m.tipo === "reaction") continue;
    const content: Qualquer[] = [];
    const midia = m.conteudo?.midia_id;
    if (["image", "document"].includes(m.tipo)) {
      const bloco = novas && midia && arquivos > 0 ? await arquivo(midia, e.token) : null;
      if (bloco) arquivos--;
      const nome = m.tipo === "image" ? "uma foto" : "um documento";
      content.push(bloco ?? { type: "text", text: `[o cliente mandou ${nome}${novas ? " que não pôde ser aberto" : " antes"}]` });
      if (m.texto) content.push({ type: "text", text: m.texto });
    } else {
      const t = m.texto || SEM_LEITURA[m.tipo] || "[mensagem de um tipo que você não consegue ler]";
      content.push({ type: "text", text: String(t).slice(0, 4000) });
    }
    turnos.push({ role: "user", content });
  }
  return turnos.reverse();
}
async function arquivo(midiaId: string, token: string): Promise<Qualquer | null> {
  try {
    const r = await baixarMidia(midiaId, token);
    if (!r.ok) return null;
    const mime = (r.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    const pdf = mime === "application/pdf";
    if (!pdf && !FOTOS.includes(mime)) {
      await r.body?.cancel();
      return null;
    }
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (!bytes.length || bytes.length > (pdf ? 5 * MB : 3.5 * MB)) return null;
    return { type: pdf ? "document" : "image", source: { type: "base64", media_type: mime, data: emBase64(bytes) } };
  } catch (erro) {
    console.error("Arquivo", erro);
    return null;
  }
}
