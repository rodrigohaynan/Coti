// =====================================================================
// Webhook do WhatsApp Cloud API
//  GET  -> verificação do endpoint pela Meta
//  POST -> mensagens recebidas e status de entrega
// (lógica; o servidor fica em index.ts)
// =====================================================================
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import {
  assinaturaValida,
  enviar,
  extrairEventos,
  marcarComoLida,
  type MensagemRecebida,
  payloadImagem,
  payloadSaida,
  resumoMensagem,
  tempoDigitando,
  textoDaSaida,
  tokenRecusado,
} from "../_shared/whatsapp.ts";
import { detectarCodigoImovel, type Estado, type Fluxo, iniciar, normalizar, responder, type Resultado } from "../_shared/motor.ts";
import { fluxoPadrao } from "../_shared/fluxos_padrao.ts";
import { fichaDoImovel, varsDoImovel } from "../_shared/imoveis.ts";
import { fichaDoContato, iaLiberada, iaLigada } from "../_shared/agente.ts";
import { atenderComIA } from "../_shared/conversa_ia.ts";
import { avisar } from "../_shared/avisos.ts";
import { marcadosEm, riscarMarcados } from "../_shared/marcar.ts";
import { pessoaDe } from "../_shared/pessoas.ts";
import { ehInstagram } from "../_shared/instagram.ts";

// deno-lint-ignore no-explicit-any
type Qualquer = any;

export async function tratarRequisicao(req: Request, db: SupabaseClient): Promise<Response> {
  const VERIFY_TOKEN = Deno.env.get("WA_VERIFY_TOKEN") ?? "";
  const APP_SECRET = Deno.env.get("WA_APP_SECRET") ?? "";
  const url = new URL(req.url);

  if (req.method === "GET") {
    const ok = url.searchParams.get("hub.mode") === "subscribe" &&
      VERIFY_TOKEN && url.searchParams.get("hub.verify_token") === VERIFY_TOKEN;
    return ok
      ? new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 })
      : new Response("Token de verificação inválido", { status: 403 });
  }
  if (req.method !== "POST") return new Response("Método não permitido", { status: 405 });

  const bruto = await req.text();
  if (!APP_SECRET || !(await assinaturaValida(bruto, req.headers.get("x-hub-signature-256"), APP_SECRET))) {
    return new Response("Assinatura inválida", { status: 401 });
  }

  let corpo: unknown;
  try {
    corpo = JSON.parse(bruto);
  } catch {
    return new Response("JSON inválido", { status: 400 });
  }

  const trabalho = (async () => {
    for (const ev of extrairEventos(corpo)) {
      try {
        if (ev.tipo === "status") {
          await db.rpc("atualizar_status_mensagem", { p_wamid: ev.wa_message_id, p_status: ev.status, p_erro: ev.erro ?? null });
        } else {
          await processarMensagem(db, ev);
        }
      } catch (e) {
        console.error("Falha ao processar evento", e);
        await db.from("webhook_eventos").insert({ corpo: corpo as object, erro: String((e as Error)?.stack ?? e) });
      }
    }
  })();

  // No Supabase, responde 200 na hora e termina o trabalho em segundo plano
  // (o "digitando…" faz o robô levar alguns segundos). A Meta reenvia se
  // não receber 200 rápido; erros ficam em webhook_eventos.
  // deno-lint-ignore no-explicit-any
  const runtime = (globalThis as any).EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(trabalho);
  else await trabalho;
  return new Response("ok", { status: 200 });
}

// ---------------------------------------------------------------------
export async function processarMensagem(db: SupabaseClient, ev: MensagemRecebida, statusInicial = "bot") {
  // 1) Canal e empresa
  const { data: canal } = await db
    .from("canais_whatsapp")
    .select("id, empresa_id, ativo, empresas(nome, segmento, config)")
    .eq("phone_number_id", ev.phone_number_id)
    .maybeSingle();
  if (!canal || !canal.ativo) return;
  const { data: segredo } = await db.from("canais_segredos").select("access_token").eq("canal_id", canal.id).single();
  const token: string = segredo!.access_token;

  // 2) Contato
  const { data: contato, error: erroContato } = await db
    .from("contatos")
    .upsert({ empresa_id: canal.empresa_id, wa_id: ev.wa_id }, { onConflict: "empresa_id,wa_id" })
    .select("id, nome, tags, interno")
    .single();
  if (erroContato) throw erroContato;
  if (!contato.nome && ev.nome) {
    await db.from("contatos").update({ nome: ev.nome }).eq("id", contato.id);
    contato.nome = ev.nome;
  }

  // 3) Conversa aberta (ou nova)
  const conversa = await conversaAberta(db, canal.empresa_id, contato.id, canal.id, statusInicial);

  // 4) Grava a mensagem (ignora reentregas da Meta)
  const quando = new Date(ev.timestamp * 1000).toISOString();
  const { data: inserida, error: erroMsg } = await db
    .from("mensagens")
    .upsert({
      empresa_id: canal.empresa_id,
      conversa_id: conversa.id,
      direcao: "entrada",
      autor: "contato",
      tipo: ev.formato,
      texto: ev.texto ?? null,
      conteudo: { ...ev.bruto, ...(ev.midia_id ? { midia_id: ev.midia_id } : {}) },
      wa_message_id: ev.wa_message_id,
      status: "recebida",
      criado_em: quando,
    }, { onConflict: "wa_message_id", ignoreDuplicates: true })
    .select("id");
  if (erroMsg) throw erroMsg;
  if (!inserida?.length) return; // duplicada

  // Reação (curtida) fica no histórico, mas não é mensagem: nada a responder, nada não lido
  if (ev.formato === "reaction") return;
  // Perfil do próprio corretor no Instagram: fica no histórico, sem resposta do robô nem aviso
  if (contato.interno && ev.wa_id.startsWith("ig:")) return;
  await db.rpc("registrar_entrada", { p_conversa: conversa.id, p_texto: resumoMensagem(ev), p_quando: quando });

  if (ev.referral) {
    await db.from("contatos").update({ dados: { origem_anuncio: ev.referral } }).eq("id", contato.id);
  }

  await atenderConversa(db, { canal, contato, conversa, token, ev, mensagemId: inserida[0].id });
}

/**
 * Prepara a resposta à última mensagem do cliente, se ela ficou sem resposta.
 * Devolve a tarefa pronta para rodar, ou null quando não há o que responder.
 * `estrita`: qualquer saída depois da mensagem, mesmo recusada, conta como resposta.
 */
export async function respostaPendente(db: SupabaseClient, conversa: Qualquer, estrita = false): Promise<(() => Promise<void>) | null> {
  const { data: ultimas } = await db.from("mensagens").select("id, direcao, tipo, texto, conteudo, status, wa_message_id, criado_em")
    .eq("conversa_id", conversa.id).order("criado_em", { ascending: false }).limit(20);
  const m = ((ultimas ?? []) as Qualquer[]).find((x) => x.direcao === "entrada" || estrita || x.status !== "falhou");
  if (m?.direcao !== "entrada" || m.tipo === "reaction" || Date.now() - Date.parse(m.criado_em) >= 864e5) return null;
  if (estrita) {
    // Uma nova tentativa por mensagem, para nunca entrar em repetição
    if (conversa.fluxo_estado?.retomada === m.id) return null;
    conversa.fluxo_estado = { ...(conversa.fluxo_estado ?? {}), retomada: m.id };
    await db.from("conversas").update({ fluxo_estado: conversa.fluxo_estado }).eq("id", conversa.id);
  }
  const { data: canal } = await db.from("canais_whatsapp")
    .select("id, empresa_id, ativo, phone_number_id, empresas(nome, segmento, config)").eq("id", conversa.canal_id).maybeSingle();
  const { data: contato } = await db.from("contatos").select("id, nome, tags, wa_id, interno").eq("id", conversa.contato_id).maybeSingle();
  const { data: segredo } = await db.from("canais_segredos").select("access_token").eq("canal_id", conversa.canal_id).maybeSingle();
  if (!canal?.ativo || !contato || !segredo) return null;
  return () =>
    atenderConversa(db, {
      canal,
      contato,
      conversa,
      token: segredo.access_token,
      mensagemId: m.id,
      ev: {
        tipo: "mensagem",
        phone_number_id: canal.phone_number_id,
        wa_id: contato.wa_id,
        wa_message_id: m.wa_message_id,
        timestamp: Date.parse(m.criado_em) / 1000,
        formato: m.tipo,
        texto: m.texto ?? undefined,
        midia_id: m.conteudo?.midia_id,
        bruto: m.conteudo ?? {},
      },
    });
}

/** Responde à mensagem já gravada ou, se o robô não está na conversa, avisa o corretor. */
export async function atenderConversa(
  db: SupabaseClient,
  // deno-lint-ignore no-explicit-any
  { canal, contato, conversa, token, ev, mensagemId }: { canal: any; contato: any; conversa: any; token: string; ev: MensagemRecebida; mensagemId: string },
) {
  const instagram = ehInstagram(ev.wa_id);
  const empresa = canal.empresas;
  const comIA = iaLigada(empresa) && (await iaLiberada(db, canal.empresa_id));
  const avisarCorretor = async (texto: string) => {
    if (ev.formato === "reaction") return;
    const { data: ficha } = await fichaDoContato(db, canal.empresa_id, contato.id, "id, nome");
    await avisar(db, canal.empresa_id, {
      titulo: `${instagram ? "📸" : "💬"} ${ficha?.nome ?? contato.nome ?? "Cliente"}`,
      texto,
      cliente: ficha?.id,
    });
  };
  const passarParaCorretor = async (texto: string) => {
    await db.from("conversas").update({ status: "aguardando" }).eq("id", conversa.id).eq("status", "bot");
    await avisarCorretor(texto);
  };

  // O próprio corretor escrevendo: a assistente vira secretária dele, sem aviso nem roteiro de cliente
  const secretaria = !instagram && comIA && (await pessoaDe(db, canal.empresa_id, ev.wa_id));
  // Número do próprio corretor não é cliente: some do CRM. Se deixar de ser da secretária, volta
  if (!instagram && comIA && !!contato.interno !== !!secretaria) {
    contato.interno = !!secretaria;
    await db.from("contatos").update(secretaria ? { interno: true, cliente_id: null } : { interno: false }).eq("id", contato.id);
  }
  if (secretaria) {
    const estado = conversa.fluxo_estado ?? {};
    if (conversa.status !== "bot" || !estado.secretaria) {
      conversa.status = "bot";
      // O que ele escreveu antes, testando como cliente, não entra na conversa de trabalho
      conversa.fluxo_estado = { ...estado, secretaria: estado.secretaria ?? { desde: new Date(ev.timestamp * 1000 - 1000).toISOString() } };
      await db.from("conversas").update({ status: "bot", fluxo_estado: conversa.fluxo_estado }).eq("id", conversa.id);
    }
  }

  // Corretor atendendo: só avisa o celular
  if (conversa.status !== "bot") return await avisarCorretor(resumoMensagem(ev));
  // No Direct o robô só fala com a chave do cartão ligada, mesmo em conversa que já era dele
  if (instagram && !(comIA && empresa?.config?.ia?.instagram === true)) return await passarParaCorretor(resumoMensagem(ev));

  // Resposta ao pedido de confirmação da visita: o corretor fica sabendo na hora
  if (conversa.fluxo_estado?.visita_perguntada) {
    await avisarCorretor(`Sobre a visita (${conversa.fluxo_estado.visita_perguntada}): ${resumoMensagem(ev)}`);
    const { visita_perguntada: _, ...resto } = conversa.fluxo_estado;
    conversa.fluxo_estado = resto;
    await db.from("conversas").update({ fluxo_estado: resto }).eq("id", conversa.id);
  }

  let enviadas = 0;
  let avisouToken = false;
  let recusada = ""; // a Meta não aceitou a resposta, e não é problema de token
  const enviarSaida = async (payload: Record<string, unknown>, texto: string, tipo: string, semPausa = false) => {
    let wamid: string | null = null;
    let erro: string | null = null;
    // "digitando…" antes de cada mensagem, para parecer uma conversa
    if (!semPausa) {
      await marcarComoLida(ev.phone_number_id, token, ev.wa_message_id, true).catch(() => {});
      await new Promise((ok) => setTimeout(ok, tempoDigitando(texto)));
    }
    try {
      wamid = await enviar(ev.phone_number_id, token, payload);
    } catch (e) {
      erro = String((e as Error).message ?? e);
      if (!tokenRecusado(e)) recusada = erro;
      else if (!avisouToken) {
        avisouToken = true;
        await avisar(db, canal.empresa_id, {
          titulo: `⚠️ ${contato.nome ?? "Um cliente"} ficou sem resposta`,
          texto: `A Meta recusou o acesso ${instagram ? "do Instagram" : "do número"}. Troque o token no CRM, em ${instagram ? "Integrações" : "Robô do WhatsApp"}.`,
        });
      }
    }
    await db.from("mensagens").insert({
      empresa_id: canal.empresa_id,
      conversa_id: conversa.id,
      direcao: "saida",
      autor: "bot",
      tipo,
      texto,
      conteudo: payload,
      wa_message_id: wamid,
      status: erro ? "falhou" : "enviada",
      erro,
    });
    if (!erro) enviadas++;
    await db.from("conversas")
      .update({ ultima_mensagem: texto.slice(0, 200), ultima_mensagem_em: new Date().toISOString() })
      .eq("id", conversa.id);
    return !erro;
  };

  // Marcou itens na lista dele: risca na hora, sem gastar IA
  const marcados = secretaria && secretaria.funcao === "pessoal" ? marcadosEm(ev.bruto) : null;
  if (secretaria && marcados) {
    await riscarMarcados(db, {
      empresaId: canal.empresa_id, fone: secretaria.fone, mensagemId, ids: marcados, para: ev.wa_id, canalId: canal.id, token, enviar: enviarSaida,
      dizer: (t) => enviarSaida(payloadSaida(ev.wa_id, { tipo: "texto", texto: t }), t, "texto"),
    });
    return;
  }

  // 5) Atendente com IA. Sem chave, desligada ou com falha, segue o roteiro fixo.
  if (comIA) {
    await marcarComoLida(ev.phone_number_id, token, ev.wa_message_id, true).catch(() => {});
    const atendeu = await atenderComIA({
      db,
      empresa: { id: canal.empresa_id, nome: empresa.nome, segmento: empresa.segmento, config: empresa.config },
      contato,
      conversa,
      mensagemId,
      ev,
      token,
      enviarSaida,
      secretaria: secretaria || null,
    });
    if (secretaria) return;
    if (recusada && !enviadas) return await passarParaCorretor(`Ficou sem resposta: ${resumoMensagem(ev)}`);
    if (atendeu) {
      if (enviadas) {
        await db.from("conversas").update({ fluxo_estado: { ...(conversa.fluxo_estado ?? {}), ia: true } }).eq("id", conversa.id);
      }
      return;
    }
    // O roteiro de botões não existe no Direct: com a IA fora do ar, quem atende é o corretor
    if (instagram) return await passarParaCorretor(resumoMensagem(ev));
  }

  const estadoAtual = (conversa.fluxo_estado ?? {}) as Estado & { iniciado?: boolean };
  const primeiroNome = (contato.nome ?? "").split(" ")[0];
  const vars: Record<string, string> = {
    nome: primeiroNome,
    nome_virgula: primeiroNome ? `, ${primeiroNome}` : "",
    empresa: empresa?.config?.nome_exibicao ?? empresa?.nome ?? "",
    ...(estadoAtual.vars ?? {}),
  };

  // 5a) Pedido de imóvel por código ("Tenho interesse no imóvel cód. 123")
  const codigo = empresa?.segmento === "imobiliario" ? detectarCodigoImovel(ev.texto) : null;
  if (codigo) {
    const { data: imovel } = await db.from("imoveis")
      .select("*").eq("empresa_id", canal.empresa_id).ilike("codigo", codigo).eq("ativo", true).maybeSingle();
    if (imovel) {
      const ficha = fichaDoImovel(imovel, empresa?.config?.site);
      const payload = imovel.foto_url
        ? payloadImagem(ev.wa_id, imovel.foto_url, ficha)
        : payloadSaida(ev.wa_id, { tipo: "texto", texto: ficha });
      await enviarSaida(payload, ficha, imovel.foto_url ? "image" : "texto");
      // Dados do imóvel entram no roteiro: o robô pula o que já sabe
      Object.assign(vars, varsDoImovel(imovel));
      if (estadoAtual.iniciado) {
        // já estava no meio do fluxo: só guarda o imóvel e espera a resposta
        await db.from("conversas").update({ fluxo_estado: { ...estadoAtual, vars } }).eq("id", conversa.id);
        return;
      }
    }
  }

  // 5b) Escolhe e executa o fluxo
  const { fluxo, fluxoId } = await escolherFluxo(db, canal.empresa_id, empresa?.segmento, conversa.fluxo_id, ev.texto);
  const resultado: Resultado = estadoAtual.iniciado
    ? responder(fluxo, { ...estadoAtual, vars }, { texto: ev.texto, id_opcao: ev.id_opcao })
    : iniciar(fluxo, vars);

  for (const s of resultado.saidas) {
    await enviarSaida(payloadSaida(ev.wa_id, s), textoDaSaida(s), s.tipo === "texto" ? "texto" : "interactive");
  }

  // Nada chegou ao cliente (ex.: token inválido): não avança o roteiro,
  // para a próxima mensagem dele recomeçar do mesmo ponto.
  if (resultado.saidas.length && enviadas === 0) {
    if (recusada) await passarParaCorretor(`Ficou sem resposta: ${resumoMensagem(ev)}`);
    return;
  }

  const atualizacao: Record<string, unknown> = {
    fluxo_id: fluxoId,
    fluxo_estado: { ...resultado.estado, iniciado: !resultado.finalizado },
  };
  for (const ef of resultado.efeitos) {
    if (ef.tipo === "criar_lead") {
      const { nome_virgula: _a, empresa: _b, ...dados } = ef.dados;
      await db.from("leads").insert({
        empresa_id: canal.empresa_id,
        contato_id: contato.id,
        conversa_id: conversa.id,
        origem: ev.referral ? "anuncio" : instagram ? "instagram" : "whatsapp",
        dados,
      });
    } else if (ef.tipo === "etiquetar") {
      const tags = Array.from(new Set([...(contato.tags ?? []), ef.valor]));
      await db.from("contatos").update({ tags }).eq("id", contato.id);
    } else if (ef.tipo === "transferir") {
      atualizacao.status = "aguardando";
    } else if (ef.tipo === "encerrar") {
      atualizacao.status = "encerrada";
    }
  }
  await db.from("conversas").update(atualizacao).eq("id", conversa.id);
}

// deno-lint-ignore no-explicit-any
async function conversaAberta(db: SupabaseClient, empresaId: string, contatoId: string, canalId: string, status: string): Promise<any> {
  const buscar = () =>
    db.from("conversas").select("*")
      .eq("contato_id", contatoId).eq("canal_id", canalId).neq("status", "encerrada")
      .maybeSingle();

  const { data } = await buscar();
  if (data) return data;

  const { data: nova, error } = await db.from("conversas")
    .insert({ empresa_id: empresaId, contato_id: contatoId, canal_id: canalId, status })
    .select("*").single();
  if (!error) return nova;

  // corrida: outra requisição criou a conversa ao mesmo tempo
  const { data: existente } = await buscar();
  if (existente) return existente;
  throw error;
}

async function escolherFluxo(
  db: SupabaseClient,
  empresaId: string,
  segmento: string,
  fluxoIdAtual: string | null,
  texto?: string,
): Promise<{ fluxo: Fluxo; fluxoId: string | null }> {
  if (fluxoIdAtual) {
    const { data } = await db.from("fluxos").select("id, definicao").eq("id", fluxoIdAtual).maybeSingle();
    if (data) return { fluxo: data.definicao as Fluxo, fluxoId: data.id };
  }
  const { data: fluxos } = await db.from("fluxos")
    .select("id, gatilho, palavras, definicao, criado_em")
    .eq("empresa_id", empresaId).eq("ativo", true).order("criado_em");

  const t = ` ${normalizar(texto ?? "")} `;
  const porPalavra = (fluxos ?? []).find((f) =>
    f.gatilho === "palavra_chave" && (f.palavras ?? []).some((p: string) => t.includes(` ${normalizar(p)} `))
  );
  const escolhido = porPalavra ?? (fluxos ?? []).find((f) => f.gatilho === "padrao");
  if (escolhido) return { fluxo: escolhido.definicao as Fluxo, fluxoId: escolhido.id };
  return { fluxo: fluxoPadrao(segmento), fluxoId: null };
}
