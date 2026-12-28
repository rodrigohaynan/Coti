import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { AGENDA_PADRAO, atender, chaveFone, completarFicha, ErroIA, iaDisponivel, iaLiberada, MODELO, passouDoLimite, type Turno } from "../_shared/agente.ts";
import { apresentar, enderecoPublico, novoSegredo } from "../_shared/conector.ts";
import { atendenteDe } from "../_shared/segmentos.ts";
import { lerPrints, printsValidos } from "../_shared/leitor.ts";
import { aprender } from "../_shared/aprendizado.ts";
import { avisar, chavePublica, enderecoValido } from "../_shared/avisos.ts";
import { respostaPendente } from "../whatsapp-webhook/handler.ts";
import { contasDoToken, testarConversas } from "../_shared/instagram.ts";
import { dadosDoNumero, tokenRecusado } from "../_shared/whatsapp.ts";

// deno-lint-ignore no-explicit-any
type Qualquer = any;
type Saida = { status: number; dados: Qualquer };
const ok = (dados: Qualquer): Saida => ({ status: 200, dados });
const falha = (status: number, erro: string, mensagem: string): Saida => ({ status, dados: { erro, mensagem } });

/** Traduz o erro da IA em algo que o corretor consiga resolver. */
export function explicar(e: unknown): string {
  const t = String((e as Error)?.message ?? e);
  if (/credit balance|billing/i.test(t)) return "A conta da Anthropic está sem crédito. Coloque crédito e teste de novo.";
  if (/IA 401|IA 403/.test(t)) return "A chave da Anthropic não foi aceita. Confira se copiou inteira.";
  if (/IA 429/.test(t)) return "Muitas mensagens ao mesmo tempo. Espere um minuto.";
  if (/recusou/.test(t)) return "A IA não quis responder a essa mensagem.";
  return "A IA não respondeu agora. Tente de novo em instantes.";
}

async function chaveAceita(): Promise<boolean | null> {
  const r = await fetch(`https://api.anthropic.com/v1/models/${MODELO()}`, {
    headers: { "x-api-key": Deno.env.get("ANTHROPIC_API_KEY") ?? "", "anthropic-version": "2023-06-01" },
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  await r?.body?.cancel();
  return !r || r.status >= 500 || r.status === 429 ? null : r.ok;
}

/** Confere na Meta se o token do número ainda vale. null = não deu para saber. */
async function numeroAceito(db: SupabaseClient, empresaId: string): Promise<{ ok: boolean | null; motivo?: string } | null> {
  const { data: canais } = await db.from("canais_whatsapp").select("id, phone_number_id")
    .eq("empresa_id", empresaId).eq("tipo", "whatsapp").eq("ativo", true).limit(1);
  const canal = canais?.[0];
  if (!canal) return null;
  const { data: segredo } = await db.from("canais_segredos").select("access_token").eq("canal_id", canal.id).maybeSingle();
  if (!segredo) return { ok: false, motivo: "Falta o token." };
  try {
    await dadosDoNumero(canal.phone_number_id, segredo.access_token);
    return { ok: true };
  } catch (e) {
    return tokenRecusado(e) ? { ok: false, motivo: (e as Error).message } : { ok: null };
  }
}

export async function tratarAcao(db: SupabaseClient, usuario: string, papel: string, corpo: Qualquer): Promise<Saida> {
  const empresaId = String(corpo.empresa_id);
  const { data: empresa } = await db.from("empresas").select("id, nome, segmento, config").eq("id", empresaId).maybeSingle();
  if (!empresa) return falha(404, "empresa", "Empresa não encontrada.");

  const liberada = await iaLiberada(db, empresaId), imoveis = empresa.segmento === "imobiliario";
  const admin = ["dono", "admin"].includes(papel);
  const comChave = liberada && iaDisponivel();

  const operador = async () => !!(await db.from("operadores").select("user_id").eq("user_id", usuario).maybeSingle()).data;

  switch (corpo.acao) {
    case "liberar": {
      if (!(await operador())) return falha(403, "operador", "Só a Cotidiana pode liberar a assistente.");
      const { error } = liberada ? { error: null } : await db.from("ia_empresas").insert({ empresa_id: empresaId });
      return error ? falha(500, "banco", "Não consegui liberar.") : ok({ ok: true });
    }
    case "situacao": {
      const { data: uso } = await db.from("robo_uso").select("dia, respostas, tokens_entrada, tokens_saida")
        .eq("empresa_id", empresaId).order("dia", { ascending: false }).limit(31);
      return ok({
        liberada,
        ia: empresa.config?.ia ?? null,
        papel,
        operador: !liberada && (await operador()),
        chave: comChave,
        chave_aceita: comChave ? await chaveAceita() : null,
        audio: !!(Deno.env.get("GROQ_API_KEY") || Deno.env.get("OPENAI_API_KEY")),
        modelo: MODELO(),
        numero: await numeroAceito(db, empresaId),
        uso: uso ?? [],
        avisos_chave: await chavePublica(db),
      });
    }
    case "simular": {
      if (!liberada) return falha(403, "liberada", "A inteligência artificial não está liberada para esta empresa.");
      if (!comChave) return falha(409, "sem_chave", "Falta colar a chave da Anthropic no Supabase.");
      const mensagens = Array.isArray(corpo.mensagens) ? corpo.mensagens.slice(-30) : [];
      const turnos: Turno[] = mensagens
        .filter((m: Qualquer) => typeof m?.texto === "string" && m.texto.trim())
        .map((m: Qualquer) => ({
          role: m.de === "robo" ? "assistant" : "user",
          content: [{ type: "text", text: m.texto.slice(0, 2000) }],
        }));
      if (turnos.at(-1)?.role !== "user") return falha(400, "mensagem", "Escreva uma mensagem.");
      // Testa com o que está na tela, mesmo antes de salvar
      const ia = { ...(empresa.config?.ia ?? {}), ...(corpo.ia && typeof corpo.ia === "object" ? corpo.ia : {}) };
      const c = { db, empresa: { ...empresa, config: { ...(empresa.config ?? {}), ia } }, simular: true };
      if (await passouDoLimite(c)) return falha(429, "limite", "O limite de respostas de hoje foi atingido.");
      try {
        const r = await atender(c, turnos, atendenteDe(empresa.segmento));
        return ok({ textos: r.textos, acoes: r.acoes, transferir: r.transferir });
      } catch (e) {
        console.error("simular", e);
        return falha(502, "ia", explicar(e instanceof ErroIA ? e : ""));
      }
    }
    // Cadastro de imóvel por print: lê as imagens e devolve a ficha para revisão
    case "ler_imovel": {
      if (!liberada || !imoveis) return falha(403, "liberada", "A inteligência artificial não está liberada para esta empresa.");
      if (!comChave) return falha(409, "sem_chave", "Falta colar a chave da Anthropic no Supabase.");
      if (!printsValidos(corpo.prints)) return falha(400, "prints", "Envie de 1 a 4 prints em JPG, PNG ou WebP.");
      if (await passouDoLimite({ db, empresa })) return falha(429, "limite", "O limite de respostas de hoje foi atingido.");
      try {
        const ficha = await lerPrints(db, empresaId, corpo.prints, typeof corpo.texto === "string" ? corpo.texto : "");
        return ficha ? ok({ ficha }) : falha(422, "sem_imovel", "Não encontrei um imóvel nesses prints. Escolha um print em que o texto apareça.");
      } catch (e) {
        console.error("ler_imovel", e);
        return falha(502, "ia", explicar(e instanceof ErroIA ? e : ""));
      }
    }
    case "salvar": {
      if (!["dono", "admin"].includes(papel)) return falha(403, "papel", "Só o administrador pode mudar o robô.");
      const n = corpo.ia ?? {};
      const ia = {
        ativo: n.ativo !== false,
        nome: String(n.nome ?? "").trim().slice(0, 30) || "LIA",
        corretor: String(n.corretor ?? "").trim().slice(0, 60),
        conhecimento: String(n.conhecimento ?? "").trim().slice(0, 6000),
        instagram: n.instagram === true, // responde também no Direct
        retomar: n.retomar !== false, // chama o cliente parado antes de fechar a janela de 24 horas
        ...(imoveis ? {} : { retomar: false }), // só a imobiliária puxa conversa parada
        limite_diario: Math.min(2000, Math.max(10, Math.round(Number(n.limite_diario)) || 300)),
      };
      const { error } = await db.from("empresas").update({ config: { ...(empresa.config ?? {}), ia } }).eq("id", empresaId);
      return error ? falha(500, "banco", "Não consegui salvar.") : ok({ ia });
    }
    // Quem manda na assistente pelo WhatsApp. Vale por comando, então só o dono muda
    case "pessoas": {
      if (!admin) return falha(403, "papel", "Só o administrador vê quem comanda a assistente.");
      const { data, error } = await db.from("assistente_pessoas").select("fone, nome, funcao").eq("empresa_id", empresaId).order("criado_em");
      return error ? falha(500, "banco", "Não consegui ler as pessoas.") : ok({ pessoas: data ?? [] });
    }
    case "pessoa_salvar": {
      if (papel !== "dono") return falha(403, "papel", "Só o dono da empresa pode dizer quem comanda a assistente.");
      const digitos = String(corpo.telefone ?? "").replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
      if (!/^[1-9]\d9?\d{8}$/.test(digitos)) return falha(400, "telefone", "Escreva o celular com DDD. Exemplo: 67 99999-0000.");
      if (!["negocio", "pessoal"].includes(corpo.funcao)) return falha(400, "funcao", "Escolha a função.");
      const nome = String(corpo.nome ?? "").trim().slice(0, 60);
      if (!nome) return falha(400, "nome", "Escreva o nome da pessoa.");
      const { data: canais } = await db.from("canais_whatsapp").select("numero_exibicao").eq("empresa_id", empresaId).eq("ativo", true);
      const fone = chaveFone(digitos);
      if (((canais ?? []) as Qualquer[]).some((c) => chaveFone(c.numero_exibicao) === fone)) return falha(400, "proprio", "Esse é o número da própria assistente. Use o celular da pessoa.");
      const { data: atuais } = await db.from("assistente_pessoas").select("fone").eq("empresa_id", empresaId);
      if ((atuais ?? []).length >= 20 && !((atuais ?? []) as Qualquer[]).some((p) => p.fone === fone)) return falha(400, "limite", "O limite é de 20 pessoas.");
      const { error } = await db.from("assistente_pessoas").upsert({ empresa_id: empresaId, fone, nome, funcao: corpo.funcao }, { onConflict: "empresa_id,fone" });
      return error ? falha(500, "banco", "Não consegui salvar.") : ok({ ok: true });
    }
    case "pessoa_apagar": {
      if (papel !== "dono") return falha(403, "papel", "Só o dono da empresa pode mudar quem comanda a assistente.");
      const { error } = await db.from("assistente_pessoas").delete().eq("empresa_id", empresaId).eq("fone", String(corpo.fone ?? ""));
      return error ? falha(500, "banco", "Não consegui tirar.") : ok({ ok: true });
    }
    // Horários em que a assistente pode marcar
    case "horarios": {
      const { data } = await db.from("crm_config").select("dados").eq("empresa_id", empresaId).maybeSingle();
      const a = { ...AGENDA_PADRAO, ...(imoveis ? {} : { weekend: false }), ...((data?.dados as Qualquer)?.calendarSettings ?? {}) };
      return ok({ horarios: a.hours, fim_de_semana: a.weekend, duracao: a.duration });
    }
    case "horarios_salvar": {
      if (!admin) return falha(403, "papel", "Só o administrador pode mudar os horários.");
      const horas = [...new Set((Array.isArray(corpo.horarios) ? corpo.horarios : []).map(String).filter((h: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(h)))].sort().slice(0, 40);
      if (!horas.length) return falha(400, "horarios", "Informe pelo menos um horário, como 09:00.");
      const duracao = Math.min(480, Math.max(15, Math.round(Number(corpo.duracao)) || 60));
      const { data, error: e } = await db.from("crm_config").select("dados").eq("empresa_id", empresaId).maybeSingle();
      if (e) return falha(500, "banco", "Não consegui ler a agenda.");
      const dados = { ...((data?.dados as Qualquer) ?? {}) };
      dados.calendarSettings = { ...AGENDA_PADRAO, ...(dados.calendarSettings ?? {}), hours: horas, weekend: corpo.fim_de_semana === true, duration: duracao };
      const { error } = await db.from("crm_config").upsert({ empresa_id: empresaId, dados }, { onConflict: "empresa_id" });
      return error ? falha(500, "banco", "Não consegui salvar.") : ok({ ok: true });
    }
    // Ligação com o sistema da empresa. O segredo só aparece para o dono, e só quando é criado
    case "conector": {
      if (!admin) return falha(403, "papel", "Só o administrador vê a ligação com o sistema.");
      const { data } = await db.from("conectores").select("url, nome, ferramentas, ativo, erro, testado_em").eq("empresa_id", empresaId).maybeSingle();
      return ok({ conector: data ?? null });
    }
    case "conector_salvar": {
      if (papel !== "dono") return falha(403, "papel", "Só o dono da empresa pode ligar o sistema.");
      const url = enderecoPublico(corpo.url);
      if (!url) return falha(400, "url", "Use um endereço completo, que comece com https:// e não seja interno.");
      const { data: antes } = await db.from("conectores").select("url, segredo").eq("empresa_id", empresaId).maybeSingle();
      // Endereço novo pede chave nova: a antiga não pode ir parar em outro servidor
      const segredo = antes && antes.url === url && !corpo.trocar_chave ? antes.segredo : novoSegredo();
      const { error } = await db.from("conectores").upsert({ empresa_id: empresaId, url, segredo, ativo: false, erro: null, ferramentas: [], nome: "" }, { onConflict: "empresa_id" });
      return error ? falha(500, "banco", "Não consegui salvar.") : ok({ url, ...(segredo === antes?.segredo ? {} : { segredo }) });
    }
    case "conector_testar": {
      if (!admin) return falha(403, "papel", "Só o administrador pode testar a ligação.");
      const { data: con } = await db.from("conectores").select("url, segredo").eq("empresa_id", empresaId).maybeSingle();
      if (!con) return falha(404, "conector", "Informe primeiro o endereço do sistema.");
      const testado_em = new Date().toISOString();
      try {
        const { nome, ferramentas } = await apresentar(con);
        if (!ferramentas.length) throw new Error("O sistema respondeu, mas não informou nenhuma ferramenta válida.");
        const { error } = await db.from("conectores").update({ nome, ferramentas, ativo: true, erro: null, testado_em }).eq("empresa_id", empresaId);
        if (error) throw error;
        return ok({ nome, ferramentas });
      } catch (e) {
        console.error("conector", e);
        const t = String((e as Error)?.message ?? "");
        const erro = /^O sistema/.test(t) ? /respondeu (401|403)/.test(t) ? "O sistema recusou a chave. Confira se ela foi colada inteira." : t : "Não consegui falar com esse endereço.";
        await db.from("conectores").update({ ativo: false, erro, testado_em }).eq("empresa_id", empresaId);
        return falha(502, "conector", erro);
      }
    }
    case "conector_apagar": {
      if (papel !== "dono") return falha(403, "papel", "Só o dono da empresa pode desligar o sistema.");
      await db.from("conectores").delete().eq("empresa_id", empresaId);
      return ok({ ok: true });
    }
    case "instagram_conectar": {
      if (!["dono", "admin"].includes(papel)) return falha(403, "papel", "Só o administrador pode conectar o Instagram.");
      const token = String(corpo.token ?? "").trim();
      if (!/^[\w.-]{40,1000}$/.test(token)) return falha(400, "token", "Esse token não parece completo. Copie de novo na Meta.");
      let contas;
      try {
        contas = await contasDoToken(token);
      } catch (e) {
        console.error("Instagram", e);
        return falha(400, "token", "O Instagram não aceitou esse token. Gere outro no painel da Meta e cole aqui.");
      }
      const quer = String(corpo.usuario ?? "");
      const conta = quer ? contas.find((c) => c.usuario === quer) : contas[0];
      if (!conta) {
        return falha(
          400,
          "conta",
          "O token foi aceito, mas não dá acesso a nenhum Instagram. Na Meta, adicione a sua conta em Gerar tokens de acesso e gere o token por lá.",
        );
      }
      if (!quer && contas.length > 1) return ok({ escolher: contas.map((c) => c.usuario) });
      try {
        await testarConversas(token, conta.id);
      } catch (e) {
        console.error("Instagram", e);
        return falha(
          400,
          "mensagens",
          `O token vale para @${conta.usuario}, mas não deixa ler as mensagens. No Instagram, ligue "Permitir acesso às mensagens" e, na Meta, inclua a permissão de mensagens (instagram_manage_messages). (${(e as Error).message})`,
        );
      }
      const { data: existente } = await db.from("canais_whatsapp").select("id, empresa_id, conectado_em, sincronizado_em").eq("phone_number_id", conta.id).maybeSingle();
      if (existente && existente.empresa_id !== empresaId) return falha(409, "outra", "Esse Instagram já está ligado a outra empresa.");
      const agora = new Date().toISOString();
      // Reconexão em até 7 dias continua de onde parou; senão, começa do zero
      const continua = existente?.sincronizado_em && Date.now() - Date.parse(existente.sincronizado_em) < 7 * 864e5;
      const { data: canal, error } = await db.from("canais_whatsapp").upsert({
        ...(existente ? { id: existente.id } : {}),
        empresa_id: empresaId,
        tipo: "instagram",
        phone_number_id: conta.id,
        waba_id: conta.idApp,
        numero_exibicao: "@" + conta.usuario,
        nome: conta.nome,
        // Só o que chegar daqui para a frente: nada de responder conversa antiga
        conectado_em: continua ? existente.conectado_em : agora,
        sincronizado_em: continua ? existente.sincronizado_em : agora,
        assinatura: null,
        erro: null,
        ativo: false,
      }, { onConflict: "phone_number_id" }).select("id").single();
      if (error) return falha(500, "banco", "Não consegui salvar a conexão.");
      const { error: erroSegredo } = await db.from("canais_segredos")
        .upsert({ canal_id: canal.id, access_token: token, atualizado_em: agora }, { onConflict: "canal_id" });
      if (erroSegredo) return falha(500, "banco", "Não consegui salvar a conexão.");
      await db.from("canais_whatsapp").update({ ativo: true }).eq("id", canal.id);
      return ok({ usuario: conta.usuario });
    }
    case "instagram_desconectar": {
      if (!["dono", "admin"].includes(papel)) return falha(403, "papel", "Só o administrador pode desconectar o Instagram.");
      const { data: canais } = await db.from("canais_whatsapp").select("id").eq("empresa_id", empresaId).eq("tipo", "instagram");
      for (const c of canais ?? []) {
        await db.from("canais_whatsapp").update({ ativo: false }).eq("id", c.id);
        await db.from("canais_segredos").delete().eq("canal_id", c.id);
      }
      return ok({ ok: true });
    }
    // "Devolver ao robô": responde na hora se o cliente ficou esperando
    case "retomar": {
      const { data: conversa } = await db.from("conversas").select("*")
        .eq("id", String(corpo.conversa_id ?? "")).eq("empresa_id", empresaId).maybeSingle();
      if (!conversa) return falha(404, "conversa", "Conversa não encontrada.");
      if (conversa.status === "encerrada") return falha(409, "encerrada", "Esta conversa já foi encerrada.");
      await db.from("conversas").update({ status: "bot" }).eq("id", conversa.id);
      conversa.status = "bot";
      const responder = comChave ? await respostaPendente(db, conversa) : null;
      if (!responder) return ok({ respondendo: false });
      const trabalho = responder().catch((e) => console.error("retomar", e));
      const runtime = (globalThis as Qualquer).EdgeRuntime;
      if (runtime?.waitUntil) runtime.waitUntil(trabalho);
      else await trabalho;
      return ok({ respondendo: true });
    }
    // Botão "Atualizar pela conversa" da ficha do cliente
    case "completar_ficha": {
      if (!liberada || !imoveis) return falha(403, "liberada", "A inteligência artificial não está liberada para esta empresa.");
      if (!comChave) return falha(409, "sem_chave", "Falta colar a chave da Anthropic no Supabase.");
      const { data: k } = await db.from("conversas").select("id, contatos(id, nome, wa_id)")
        .eq("id", String(corpo.conversa_id ?? "")).eq("empresa_id", empresaId).maybeSingle();
      if (!k) return falha(404, "conversa", "Conversa não encontrada.");
      const c = { db, empresa, contato: (k as Qualquer).contatos, conversaId: k.id };
      if (await passouDoLimite(c)) return falha(429, "limite", "O limite de respostas de hoje foi atingido.");
      try {
        const anotados = await completarFicha(c);
        return ok({ novos: anotados.length });
      } catch (e) {
        console.error("completar_ficha", e);
        return falha(502, "ia", explicar(e instanceof ErroIA ? e : ""));
      }
    }
    // O que o robô aprendeu com as conversas
    case "aprendizados": {
      const [licoes, analises] = await Promise.all([
        db.from("robo_aprendizados").select("id, texto, motivo, ativa, criado_em").eq("empresa_id", empresaId).order("criado_em", { ascending: false }).limit(60),
        db.from("robo_analises").select("nota, resumo, faltou, criado_em, conversas(contato_id)").eq("empresa_id", empresaId).order("criado_em", { ascending: false }).limit(10),
      ]);
      if (licoes.error || analises.error) return falha(500, "banco", "Não consegui ler o que o robô aprendeu.");
      return ok({ licoes: licoes.data ?? [], analises: ((analises.data ?? []) as Qualquer[]).map(({ conversas, ...a }) => ({ ...a, contato_id: conversas?.contato_id ?? null })) });
    }
    case "aprendizado_mudar": {
      if (!["dono", "admin"].includes(papel)) return falha(403, "papel", "Só o administrador pode mudar o robô.");
      const { data, error } = await db.from("robo_aprendizados").update({ ativa: corpo.ativa === true })
        .eq("id", String(corpo.id ?? "")).eq("empresa_id", empresaId).select("id");
      return error || !data?.length ? falha(404, "licao", "Não encontrei essa lição.") : ok({ ok: true });
    }
    // Analisa agora a última conversa atendida pelo robô (ou a escolhida)
    case "aprender_agora": {
      if (!["dono", "admin"].includes(papel)) return falha(403, "papel", "Só o administrador pode mudar o robô.");
      if (!liberada) return falha(403, "liberada", "A inteligência artificial não está liberada para esta empresa.");
      if (!comChave) return falha(409, "sem_chave", "Falta colar a chave da Anthropic no Supabase.");
      if (await passouDoLimite({ db, empresa })) return falha(429, "limite", "O limite de respostas de hoje foi atingido.");
      const { data } = await db.from("conversas").select("id").eq("empresa_id", empresaId).order("ultima_mensagem_em", { ascending: false }).limit(10);
      const ids = ((data ?? []) as Qualquer[]).map((k) => k.id).filter((id) => !corpo.conversa_id || id === corpo.conversa_id);
      try {
        for (const id of ids) {
          const a = await aprender(db, empresa, id);
          if (!a) continue;
          await db.from("conversas").update({ aprendida_em: new Date().toISOString() }).eq("id", id);
          return ok(a);
        }
        return falha(404, "conversa", "Ainda não há conversa do robô para analisar.");
      } catch (e) {
        console.error("aprender_agora", e);
        return falha(502, "ia", explicar(e instanceof ErroIA ? e : ""));
      }
    }
    case "aviso_ligar": {
      const s = corpo.aparelho ?? {};
      const valido = typeof s.endpoint === "string" && s.endpoint.length < 1000 && enderecoValido(s.endpoint) &&
        /^[\w-]{80,100}$/.test(s.keys?.p256dh ?? "") && /^[\w-]{16,40}$/.test(s.keys?.auth ?? "");
      if (!valido) return falha(400, "aparelho", "Este navegador não informou um endereço de aviso válido.");
      const { error } = await db.from("avisos_aparelhos").upsert({
        endpoint: s.endpoint,
        empresa_id: empresaId,
        user_id: usuario,
        p256dh: s.keys.p256dh,
        auth: s.keys.auth,
      }, { onConflict: "endpoint" });
      return error ? falha(500, "banco", "Não consegui ligar os avisos.") : ok({ ok: true });
    }
    case "aviso_desligar": {
      await db.from("avisos_aparelhos").delete().eq("endpoint", String(corpo.endpoint ?? "")).eq("user_id", usuario);
      return ok({ ok: true });
    }
    case "aviso_testar":
      return ok({
        enviados: await avisar(db, empresaId, { titulo: "Avisos ligados ✅", texto: "É assim que você será chamado quando um cliente precisar." }),
      });
  }
  return falha(400, "acao", "Ação desconhecida.");
}
