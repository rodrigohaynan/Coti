// =====================================================================
// Envio de mensagem pelo painel (atendente humano).
// POST { conversa_id, texto }                       -> texto livre (janela de 24h)
// POST { conversa_id, imovel_id }                   -> ficha de um imóvel
// POST { conversa_id, template: { nome, idioma?, parametros? } } -> fora da janela
// =====================================================================
import { clienteAdmin, CORS, json, papelNaEmpresa, usuarioDaRequisicao } from "../_shared/supabase.ts";
import { enviar, ErroWhatsApp, payloadImagem, payloadSaida, payloadTemplate } from "../_shared/whatsapp.ts";
import { fichaDoImovel } from "../_shared/imoveis.ts";
import { respondeuPergunta } from "../_shared/pergunta.ts";

const JANELA_MS = 24 * 60 * 60 * 1000;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);

  const usuario = await usuarioDaRequisicao(req);
  if (!usuario) return json({ erro: "Não autenticado" }, 401);

  const corpo = await req.json().catch(() => ({}));
  const { conversa_id, texto, template, imovel_id } = corpo ?? {};
  if (!conversa_id) return json({ erro: "conversa_id é obrigatório" }, 400);

  const db = clienteAdmin();
  const { data: conversa } = await db
    .from("conversas")
    .select("id, empresa_id, canal_id, status, fluxo_estado, atribuida_a, ultima_entrada_em, contatos(wa_id), canais_whatsapp(phone_number_id), empresas(config)")
    .eq("id", conversa_id)
    .maybeSingle();
  if (!conversa) return json({ erro: "Conversa não encontrada" }, 404);
  if (!(await papelNaEmpresa(db, usuario.id, conversa.empresa_id))) return json({ erro: "Sem acesso" }, 403);

  // deno-lint-ignore no-explicit-any
  const para = (conversa.contatos as any).wa_id as string;
  // deno-lint-ignore no-explicit-any
  const phoneNumberId = (conversa.canais_whatsapp as any).phone_number_id as string;
  const janelaAberta = !!conversa.ultima_entrada_em &&
    Date.now() - new Date(conversa.ultima_entrada_em).getTime() < JANELA_MS;

  let payload: Record<string, unknown>;
  let textoHistorico: string;
  let tipo = "texto";

  if (template?.nome) {
    const params: string[] = Array.isArray(template.parametros) ? template.parametros.map(String) : [];
    payload = payloadTemplate(para, template.nome, template.idioma ?? "pt_BR", params);
    textoHistorico = `[Modelo: ${template.nome}]${params.length ? " " + params.join(" | ") : ""}`;
    tipo = "template";
  } else {
    if (!janelaAberta) {
      return json({
        erro: "janela_fechada",
        mensagem: "Passaram 24h desde a última mensagem do cliente. Use um modelo aprovado (template).",
      }, 422);
    }
    if (imovel_id) {
      const { data: imovel } = await db.from("imoveis").select("*")
        .eq("id", imovel_id).eq("empresa_id", conversa.empresa_id).maybeSingle();
      if (!imovel) return json({ erro: "Imóvel não encontrado" }, 404);
      // deno-lint-ignore no-explicit-any
      textoHistorico = fichaDoImovel(imovel, (conversa.empresas as any)?.config?.site);
      payload = imovel.foto_url
        ? payloadImagem(para, imovel.foto_url, textoHistorico)
        : payloadSaida(para, { tipo: "texto", texto: textoHistorico });
      tipo = imovel.foto_url ? "image" : "texto";
    } else {
      if (typeof texto !== "string" || !texto.trim()) return json({ erro: "Texto vazio" }, 400);
      textoHistorico = texto.trim();
      payload = payloadSaida(para, { tipo: "texto", texto: textoHistorico });
    }
  }

  const { data: segredo } = await db.from("canais_segredos").select("access_token").eq("canal_id", conversa.canal_id).single();
  if (!segredo) return json({ erro: "Canal sem token configurado" }, 500);

  let wamid: string | null = null;
  let erro: string | null = null;
  try {
    wamid = await enviar(phoneNumberId, segredo.access_token, payload);
  } catch (e) {
    erro = e instanceof ErroWhatsApp ? e.message : String(e);
  }

  const { data: msg } = await db.from("mensagens").insert({
    empresa_id: conversa.empresa_id,
    conversa_id: conversa.id,
    direcao: "saida",
    autor: "atendente",
    atendente_id: usuario.id,
    tipo,
    texto: textoHistorico,
    conteudo: payload,
    wa_message_id: wamid,
    status: erro ? "falhou" : "enviada",
    erro,
  }).select("*").single();

  // Atendente respondeu: a conversa passa a ser humana, a não ser que fosse só uma dúvida do robô
  const segue = erro ? null : respondeuPergunta(conversa);
  await db.from("conversas").update({
    ...(segue ? { fluxo_estado: segue } : { status: "humano" }),
    atribuida_a: conversa.atribuida_a ?? usuario.id,
    ultima_mensagem: textoHistorico.slice(0, 200),
    ultima_mensagem_em: new Date().toISOString(),
    nao_lidas: 0,
  }).eq("id", conversa.id);

  if (erro) return json({ erro: "falha_envio", mensagem: erro, registro: msg }, 502);
  return json({ ok: true, mensagem: msg });
});
