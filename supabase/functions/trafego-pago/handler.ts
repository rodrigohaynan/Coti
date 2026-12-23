// Tráfego pago: cria campanha, conjunto e anúncio na Meta, sempre PAUSADOS.
// Só começa a gastar quando a pessoa confirma "Colocar no ar" (ação ligar) ou liga no Gerenciador.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { paginaDoImovel } from "../_shared/imoveis.ts";
import { tokenLongo } from "../_shared/whatsapp.ts";
import { aplicar, auditar, lerResultados, versoesDe } from "./auditoria.ts";
import { ErroMeta, explicar, meta } from "./meta.ts";
import { escrever } from "./redator.ts";

// deno-lint-ignore no-explicit-any
type Qualquer = any;
type Saida = { status: number; dados: Qualquer };
const ok = (dados: Qualquer): Saida => ({ status: 200, dados });
const falha = (status: number, erro: string, mensagem: string, extra: Qualquer = {}): Saida => ({ status, dados: { erro, mensagem, ...extra } });

const ESTADOS: Record<string, string> = {
  AC: "Acre", AL: "Alagoas", AP: "Amapa", AM: "Amazonas", BA: "Bahia", CE: "Ceara", DF: "Distrito Federal", ES: "Espirito Santo", GO: "Goias",
  MA: "Maranhao", MT: "Mato Grosso", MS: "Mato Grosso do Sul", MG: "Minas Gerais", PA: "Para", PB: "Paraiba", PR: "Parana", PE: "Pernambuco", PI: "Piaui",
  RJ: "Rio de Janeiro", RN: "Rio Grande do Norte", RS: "Rio Grande do Sul", RO: "Rondonia", RR: "Roraima", SC: "Santa Catarina", SP: "Sao Paulo", SE: "Sergipe", TO: "Tocantins",
};
const simples = (t: unknown) => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\(.*?\)|\bstate of\b|\bestado d[eoa]\b/g, "").trim();

/** Acha a cidade certa: há mais de uma Campo Grande no Brasil, por isso o estado precisa bater. */
export async function acharCidade(token: string, cidade: string, uf: string): Promise<{ key: string; name: string } | null> {
  const q = new URLSearchParams({ type: "adgeolocation", location_types: '["city"]', country_code: "BR", q: cidade, limit: "50" });
  const { data } = await meta(`search?${q}`, token);
  const estado = simples(ESTADOS[uf.toUpperCase()]);
  const achou = ((data ?? []) as Qualquer[]).filter((c) => simples(c.name) === simples(cidade) && (!c.country_code || c.country_code === "BR"));
  const certo = achou.find((c) => estado && simples(c.region) === estado);
  return certo ? { key: String(certo.key), name: certo.name } : null;
}

const PRECISA = ["ads_management", "pages_show_list", "pages_read_engagement"];
const DESTINOS = ["direct", "whatsapp", "site"] as const;
// Quem demonstra interesse em imóveis, pelos códigos da própria Meta
const COMUNS = [["6002986908368", "Casa (imóveis)"], ["6003103732434", "Apartamento (imóveis)"]];
const INTERESSES: Record<string, string[][]> = {
  venda: [...COMUNS, ["6003174415534", "Comprador de primeiro imóvel"], ["6003693537583", "Propriedade de imóveis"], ["6003446239080", "Investimento imobiliário"]],
  aluguel: [...COMUNS, ["6003328429697", "Aluguel (imóveis)"]],
};
const POSICOES: Record<string, string[]> = { feed: ["stream", "profile_feed", "explore_home"], story: ["story", "reels"] };

async function conectar(db: SupabaseClient, empresa: string, corpo: Qualquer): Promise<Saida> {
  let token = String(corpo.token ?? "").trim();
  let expira: string | null = null;
  if (!token) return falha(400, "token", "Cole o token da Meta.");
  const longo = await tokenLongo(token);
  token = longo.token;
  expira = longo.expiraEm;

  // Se a Meta não listar as permissões, segue: as próximas consultas acusam o que faltar
  const { data: permissoes } = await meta("me/permissions", token).catch((e) => {
    if (e instanceof ErroMeta && [102, 190].includes(e.codigo)) throw e;
    return { data: null };
  });
  const tem = new Set(((permissoes ?? []) as Qualquer[]).filter((p) => p.status === "granted").map((p) => p.permission));
  const falta = permissoes?.length ? PRECISA.filter((p) => !tem.has(p)) : [];
  if (falta.length) return falha(400, "permissao", `Faltou marcar no token: ${falta.join(", ")}.`);

  const { data: contas } = await meta("me/adaccounts?fields=account_id,name,currency,account_status&limit=50", token);
  const { data: paginas } = await meta("me/accounts?fields=id,name,instagram_business_account{id,username}&limit=50", token);
  if (!contas?.length) return falha(400, "conta", "Esse acesso não enxerga nenhuma conta de anúncios. Dê a ele acesso à sua conta e gere o token de novo.");
  const comInsta = ((paginas ?? []) as Qualquer[]).filter((p) => p.instagram_business_account?.id);
  if (!comInsta.length) return falha(400, "pagina", "Não achei uma Página do Facebook ligada ao seu Instagram. Ligue as duas e dê acesso à Página.");

  // O Instagram já usado no CRM decide a Página; o resto a pessoa escolhe
  const { data: canais } = await db.from("canais_whatsapp").select("numero_exibicao").eq("empresa_id", empresa).eq("tipo", "instagram").eq("ativo", true).limit(1);
  const arroba = String(canais?.[0]?.numero_exibicao ?? "").replace("@", "").toLowerCase();
  const escolher = (lista: Qualquer[], id: unknown, chave: string) => (id ? lista.find((x) => String(x[chave]) === String(id)) : lista.length === 1 ? lista[0] : undefined);
  const conta = escolher(contas, corpo.conta_id, "account_id");
  const pagina = escolher(comInsta, corpo.pagina_id, "id") ?? (corpo.pagina_id ? undefined : comInsta.find((p) => arroba && p.instagram_business_account.username?.toLowerCase() === arroba));
  if (!conta || !pagina) {
    return ok({
      escolher: {
        contas: contas.map((c: Qualquer) => ({ id: c.account_id, nome: c.name })),
        paginas: comInsta.map((p) => ({ id: p.id, nome: `${p.name} (@${p.instagram_business_account.username})` })),
        pagina_id: pagina?.id ?? null,
      },
    });
  }
  const dados = {
    conta_id: String(conta.account_id), conta: conta.name, moeda: conta.currency, pagina_id: String(pagina.id), pagina: pagina.name,
    instagram_id: String(pagina.instagram_business_account.id), instagram: pagina.instagram_business_account.username,
  };
  const { error } = await db.from("trafego_contas").upsert({ empresa_id: empresa, access_token: token, dados, expira_em: expira, atualizado_em: new Date().toISOString() }, { onConflict: "empresa_id" });
  if (error) return falha(500, "banco", "Não consegui salvar a conexão.");
  return ok({ conta: dados, expira_em: expira });
}

const reais = (v: number) => Math.round(v * 100);

export function validar(c: Qualquer): string | null {
  if (!DESTINOS.includes(c.destino)) return "Escolha para onde o anúncio leva.";
  if (!(c.diaria >= 6 && c.diaria <= 1000)) return "O valor por dia precisa ficar entre R$ 6 e R$ 1.000.";
  if (!(Number.isInteger(c.dias) && c.dias >= 1 && c.dias <= 60)) return "Escolha de 1 a 60 dias.";
  if (!(Number.isInteger(c.idade_min) && c.idade_min >= 18 && c.idade_min <= 65)) return "A idade mínima vai de 18 a 65 anos.";
  if (![0, 20, 40, 80].includes(c.raio)) return "Escolha a região do anúncio.";
  if (!c.publicacao_id && !c.imagem) return "Falta a imagem do anúncio.";
  if (c.publicacao_id && !/^\d{5,30}$/.test(c.publicacao_id)) return "Escolha uma publicação do Instagram.";
  for (const i of [c.imagem, c.imagem_b]) if (i && (i.length > 9_000_000 || !/^[A-Za-z0-9+/=]+$/.test(i))) return "A imagem do anúncio não é válida.";
  return null;
}

async function criar(db: SupabaseClient, empresa: string, linha: Qualquer, corpo: Qualquer): Promise<Saida> {
  const c = {
    destino: String(corpo.destino ?? ""), diaria: Number(corpo.diaria), dias: Number(corpo.dias), idade_min: Number(corpo.idade_min ?? 25), raio: Number(corpo.raio ?? 0),
    formato: corpo.formato === "story" ? "story" : "feed", legenda: String(corpo.legenda ?? "").trim().slice(0, 2200), titulo: String(corpo.titulo ?? "").trim().slice(0, 90),
    imagem: String(corpo.imagem ?? ""), publicacao_id: String(corpo.publicacao_id ?? ""),
    legenda_b: String(corpo.legenda_b ?? "").trim().slice(0, 2200), imagem_b: String(corpo.imagem_b ?? ""), interesses: corpo.interesses !== false,
  };
  const errado = validar(c);
  if (errado) return falha(400, "dados", errado);
  const { data: imovel } = await db.from("imoveis").select("id, codigo, titulo, cidade, uf, finalidade").eq("empresa_id", empresa).eq("id", String(corpo.imovel_id ?? "")).maybeSingle();
  if (!imovel) return falha(404, "imovel", "Imóvel não encontrado.");
  const { data: emp } = await db.from("empresas").select("config").eq("id", empresa).maybeSingle();
  const pagina = paginaDoImovel(emp?.config?.site, imovel.codigo);
  if (c.destino === "site" && !pagina) return falha(400, "site", "Este imóvel ainda não tem página no site.");

  const token = linha.access_token, d = linha.dados, act = `act_${d.conta_id}`;
  if (d.moeda !== "BRL") return falha(400, "moeda", `Sua conta de anúncios usa ${d.moeda}. Por aqui só funciona com conta em reais.`);
  const cidade = await acharCidade(token, imovel.cidade ?? "", imovel.uf || "MS");
  if (!cidade) return falha(400, "cidade", `A Meta não reconheceu a cidade “${imovel.cidade ?? ""}”. Confira a cidade no cadastro do imóvel.`);

  const nome = `Imóvel ${imovel.codigo} · ${imovel.titulo ?? ""}`.slice(0, 120);
  const conversa = c.destino !== "site";
  const pergunta = `Olá! Tenho interesse no imóvel código ${imovel.codigo}.`;
  const link = c.destino === "site" ? pagina! : c.destino === "whatsapp" ? "https://api.whatsapp.com/send" : "https://www.instagram.com";
  const botao = c.destino === "site"
    ? { type: "LEARN_MORE", value: { link } }
    : c.destino === "whatsapp"
    ? { type: "WHATSAPP_MESSAGE", value: { app_destination: "WHATSAPP", link } }
    : { type: "INSTAGRAM_MESSAGE", value: { app_destination: "INSTAGRAM_DIRECT", link } };
  // O cliente toca e a conversa já começa com o código do imóvel
  const boasVindas = {
    type: "VISUAL_EDITOR", version: 2, landing_screen_type: "welcome_message", media_type: "text",
    text_format: c.destino === "whatsapp"
      ? { customer_action_type: "autofill_message", message: { text: "Olá! Que bom ter você aqui.", autofill_message: { content: pergunta } } }
      : { customer_action_type: "ice_breakers", message: { text: "Olá! Que bom ter você aqui.", ice_breakers: [{ title: pergunta.slice(0, 80) }], quick_replies: [] } },
  };

  let campanha = "";
  try {
    const subir = async (bytes: string): Promise<string> => {
      const { images } = await meta(`${act}/adimages`, token, { bytes });
      const h = (Object.values(images ?? {})[0] as Qualquer)?.hash;
      if (!h) throw new ErroMeta("a imagem não foi aceita.");
      return h;
    };
    const hash = c.publicacao_id ? "" : await subir(c.imagem);
    // Segunda versão no mesmo conjunto: a verba é a mesma, dividida entre as duas
    const pecas = [{ nome: "A", texto: c.legenda, hash }];
    if (!c.publicacao_id && c.legenda_b) pecas.push({ nome: "B", texto: c.legenda_b, hash: c.imagem_b ? await subir(c.imagem_b) : hash });
    campanha = (await meta(`${act}/campaigns`, token, {
      name: nome, objective: conversa ? "OUTCOME_ENGAGEMENT" : "OUTCOME_TRAFFIC", status: "PAUSED", special_ad_categories: [], is_adset_budget_sharing_enabled: false,
    })).id;
    const local: Qualquer = { key: cidade.key, ...(c.raio ? { radius: c.raio, distance_unit: "kilometer" } : {}) };
    const criarConjunto = async (interesses: boolean): Promise<string> => (await meta(`${act}/adsets`, token, {
      name: `${cidade.name}${c.raio ? ` + ${c.raio} km` : ""} · ${c.idade_min}+`,
      campaign_id: campanha, status: "PAUSED", billing_event: "IMPRESSIONS", bid_strategy: "LOWEST_COST_WITHOUT_CAP",
      optimization_goal: conversa ? "CONVERSATIONS" : "LINK_CLICKS",
      destination_type: c.destino === "site" ? "WEBSITE" : c.destino === "whatsapp" ? "WHATSAPP" : "INSTAGRAM_DIRECT",
      promoted_object: { page_id: d.pagina_id },
      daily_budget: reais(c.diaria),
      end_time: new Date(Date.now() + c.dias * 86400000).toISOString(),
      targeting: {
        geo_locations: { cities: [local], location_types: ["home", "recent"] }, age_min: c.idade_min, age_max: 65,
        publisher_platforms: ["instagram"], ...(c.publicacao_id ? {} : { instagram_positions: POSICOES[c.formato] }),
        ...(interesses ? { flexible_spec: [{ interests: (INTERESSES[imovel.finalidade] ?? INTERESSES.venda).map(([id, name]) => ({ id, name })) }] } : {}),
        targeting_automation: { advantage_audience: 0 },
      },
    })).id;
    const conjunto = await criarConjunto(c.interesses).catch((e) => {
      // A Meta aposenta interesses de tempos em tempos: nesse caso, segue sem o filtro
      if (!c.interesses || !(e instanceof ErroMeta) || !(e.sub === 1870247 || /direcionamento detalhado|detailed targeting|interest/i.test(e.message))) throw e;
      console.error("interesses recusados", e.message);
      return criarConjunto(false);
    });
    const criativo = async (v: { texto: string; hash: string }, comBoasVindas: boolean): Promise<string> =>
      (await meta(`${act}/adcreatives`, token, c.publicacao_id
        ? { name: nome, object_id: d.pagina_id, instagram_user_id: d.instagram_id, source_instagram_media_id: c.publicacao_id, call_to_action: botao }
        : {
          name: nome,
          object_story_spec: {
            page_id: d.pagina_id, instagram_user_id: d.instagram_id,
            link_data: { message: v.texto, name: c.titulo || imovel.titulo, link, image_hash: v.hash, call_to_action: botao, ...(comBoasVindas ? { page_welcome_message: boasVindas } : {}) },
          },
        })).id;
    const versoes: Qualquer[] = [];
    for (const v of pecas) {
      const id = await criativo(v, conversa).catch((e) => {
        // A saudação pronta é um extra: se a Meta não gostar dela, o anúncio segue sem
        if (conversa && !c.publicacao_id && /welcome|greeting|sauda|boas-vindas/i.test(String(e?.message))) return criativo(v, false);
        throw e;
      });
      const criado = await meta(`${act}/ads`, token, { name: pecas.length > 1 ? `${nome.slice(0, 110)} · ${v.nome}` : nome, adset_id: conjunto, creative: { creative_id: id }, status: "PAUSED" });
      versoes.push({ id: criado.id, nome: v.nome, texto: v.texto });
    }
    const anuncio = versoes[0].id;
    const resumo = { destino: c.destino, diaria: c.diaria, dias: c.dias, raio: c.raio, cidade: cidade.name, formato: c.publicacao_id ? "publicacao" : c.formato, versoes };
    const id_ = crypto.randomUUID();
    await db.from("trafego_anuncios").insert({ id: id_, empresa_id: empresa, imovel_id: imovel.id, conta_id: d.conta_id, campanha_id: campanha, conjunto_id: conjunto, anuncio_id: anuncio, resumo });
    return ok({ id: id_, campanha_id: campanha, link: gerenciador(d.conta_id, campanha), resumo });
  } catch (e) {
    // Nada pela metade no Gerenciador: apagar a campanha apaga o que está dentro dela
    if (campanha) await meta(campanha, token, undefined, "DELETE").catch(() => console.error("campanha incompleta não apagada", campanha));
    throw e;
  }
}
const fimDe = (a: Qualquer) => a.resumo?.fim ?? new Date(Date.parse(a.criado_em) + (a.resumo?.dias ?? 0) * 86400000).toISOString();
const gravarResumo = (db: SupabaseClient, a: Qualquer, extra: Qualquer) => db.from("trafego_anuncios").update({ resumo: { ...a.resumo, ...extra } }).eq("id", a.id);

/** Coloca no ar. Na primeira vez, os dias contratados começam a contar agora. */
async function ligar(db: SupabaseClient, linha: Qualquer, a: Qualquer): Promise<Saida> {
  const token = linha.access_token;
  const aviso = await alerta(linha);
  if (aviso) return falha(400, "conta", aviso);
  // Já rodou? Então vale o prazo que estava valendo, para não gastar além do combinado
  const { insights } = await meta(`${a.campanha_id}?fields=${encodeURIComponent("insights.date_preset(maximum){spend}")}`, token);
  const jaRodou = !!a.resumo?.ligado_em || Number(insights?.data?.[0]?.spend ?? 0) > 0;
  const fim = jaRodou ? fimDe(a) : new Date(Date.now() + a.resumo.dias * 86400000).toISOString();
  if (Date.parse(fim) <= Date.now()) return falha(400, "terminou", "O período deste anúncio já terminou. Envie um novo pelo imóvel.");
  // A campanha é a última: se algo falhar antes, nada vai ao ar
  await meta(a.conjunto_id, token, { status: "ACTIVE", ...(jaRodou ? {} : { end_time: fim }) });
  // Versão pausada pela auditoria continua pausada
  const pausadas: string[] = a.resumo?.pausadas ?? [];
  for (const v of versoesDe(a)) if (!pausadas.includes(v.id)) await meta(v.id, token, { status: "ACTIVE" });
  await meta(a.campanha_id, token, { status: "ACTIVE" });
  await gravarResumo(db, a, { fim, ligado_em: a.resumo?.ligado_em ?? new Date().toISOString() });
  return ok({ fim });
}
async function pausar(db: SupabaseClient, linha: Qualquer, a: Qualquer): Promise<Saida> {
  await meta(a.campanha_id, linha.access_token, { status: "PAUSED" });
  // Pode ter sido ligado no Gerenciador: marca como já usado para não ganhar prazo novo
  if (!a.resumo?.ligado_em) await gravarResumo(db, a, { fim: fimDe(a), ligado_em: new Date().toISOString() });
  return ok({ ok: true });
}
export const gerenciador = (conta: string, campanha: string) =>
  `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${conta}&selected_campaign_ids=${campanha}`;

/** O que impede a conta de veicular, mesmo com o anúncio ligado. null = tudo certo ou não deu para saber. */
export function alertaDaConta(c: Qualquer): string | null {
  if (c.account_status === 2) return "A Meta desativou esta conta de anúncios. Veja o motivo no Gerenciador.";
  if ([3, 8, 9].includes(c.account_status)) return "Há pagamento pendente na conta de anúncios. Os anúncios não rodam até acertar.";
  if (c.account_status !== undefined && c.account_status !== 1) return "A conta de anúncios não está ativa. Veja a situação no Gerenciador.";
  const limite = Number(c.spend_cap ?? 0), gasto = Number(c.amount_spent ?? 0);
  if (limite > 0 && gasto >= limite) {
    return c.is_prepay_account
      ? "A conta de anúncios está sem saldo. Adicione fundos na Cobrança do Gerenciador para os anúncios rodarem."
      : "A conta chegou ao limite de gastos definido nela. Aumente ou zere o limite na Cobrança do Gerenciador para os anúncios rodarem.";
  }
  if (!c.funding_source && !c.is_prepay_account) return "A conta de anúncios está sem forma de pagamento.";
  return null;
}
async function alerta(linha: Qualquer): Promise<string | null> {
  try {
    return alertaDaConta(await meta(`act_${linha.dados.conta_id}?fields=account_status,spend_cap,amount_spent,funding_source,is_prepay_account`, linha.access_token));
  } catch (e) {
    return explicar(e).mensagem;
  }
}
async function enviados(db: SupabaseClient, empresa: string, linha: Qualquer) {
  const { data } = await db.from("trafego_anuncios").select("*").eq("empresa_id", empresa).order("criado_em", { ascending: false }).limit(25);
  const lista = (data ?? []) as Qualquer[];
  let vivo = new Map<string, Qualquer>(), erro: Qualquer = null;
  try {
    vivo = await lerResultados(linha.access_token, lista);
  } catch (e) {
    erro = explicar(e);
  }
  return {
    erro,
    anuncios: lista.map((a) => ({
      id: a.id, fim: a.resumo?.ligado_em ? fimDe(a) : null, imovel_id: a.imovel_id, criado_em: a.criado_em, link: gerenciador(a.conta_id, a.campanha_id),
      resumo: { ...a.resumo, versoes: undefined }, auditoria: a.auditoria,
      ...(vivo.get(a.campanha_id) ?? { situacao: null, versoes: [], gasto: 0, alcance: 0, cliques: 0, conversas: 0 }),
    })),
  };
}

export async function tratar(db: SupabaseClient, papel: string | null, corpo: Qualquer): Promise<Saida> {
  if (papel !== "dono" && papel !== "admin") return falha(403, "sem_acesso", "Só o dono ou um administrador cuida do tráfego pago.");
  const empresa = String(corpo.empresa_id);
  try {
    if (corpo.acao === "conectar") return await conectar(db, empresa, corpo);
    if (corpo.acao === "desconectar") {
      await db.from("trafego_contas").delete().eq("empresa_id", empresa);
      return ok({ ok: true });
    }
    const { data: linha } = await db.from("trafego_contas").select("*").eq("empresa_id", empresa).maybeSingle();
    if (corpo.acao === "situacao") {
      if (!linha) return ok({ conta: null, anuncios: [] });
      const [aviso, lista] = await Promise.all([alerta(linha), enviados(db, empresa, linha)]);
      return ok({ conta: linha.dados, expira_em: linha.expira_em, aviso, ...lista });
    }
    if (!linha) return falha(409, "sem_conta", "Conecte a conta de anúncios em Integrações.");
    if (corpo.acao === "publicacoes") {
      const { data } = await meta(`${linha.dados.instagram_id}/media?fields=id,caption,media_type,media_url,thumbnail_url,timestamp&limit=18`, linha.access_token);
      return ok({
        publicacoes: ((data ?? []) as Qualquer[]).map((m) => ({ id: m.id, legenda: String(m.caption ?? "").slice(0, 120), imagem: m.thumbnail_url ?? m.media_url ?? null, quando: m.timestamp })),
      });
    }
    if (corpo.acao === "auto") {
      await db.from("trafego_contas").update({ dados: { ...linha.dados, auto: corpo.valor === true } }).eq("empresa_id", empresa);
      return ok({ auto: corpo.valor === true });
    }
    if (corpo.acao === "auditar") {
      await auditar(db, linha);
      return ok({ ok: true });
    }
    if (corpo.acao === "aplicar") {
      const { data: a } = await db.from("trafego_anuncios").select("*").eq("empresa_id", empresa).eq("id", String(corpo.id ?? "")).maybeSingle();
      const s = a?.auditoria?.sugestoes?.find((x: Qualquer) => x.tipo === corpo.tipo && x.tipo !== "dica");
      if (!s) return falha(404, "sugestao", "Essa sugestão não vale mais. Atualize a lista.");
      await aplicar(db, linha.access_token, a, s);
      const auditoria = {
        ...a.auditoria, sugestoes: a.auditoria.sugestoes.filter((x: Qualquer) => x !== s),
        feitas: [...(a.auditoria.feitas ?? []), { em: new Date().toISOString(), texto: s.texto, ...(s.novo ? { novo: s.novo } : {}) }].slice(-5),
      };
      await db.from("trafego_anuncios").update({ auditoria }).eq("id", a.id);
      return ok({ ok: true });
    }
    if (corpo.acao === "textos") {
      const { data: imovel } = await db.from("imoveis").select("*").eq("empresa_id", empresa).eq("id", String(corpo.imovel_id ?? "")).maybeSingle();
      if (!imovel) return falha(404, "imovel", "Imóvel não encontrado.");
      const { data: liberada } = await db.from("ia_empresas").select("empresa_id").eq("empresa_id", empresa).maybeSingle();
      if (!liberada) return falha(403, "ia", "A IA não está liberada para esta empresa.");
      try {
        return ok(await escrever(db, empresa, imovel, corpo.mostrar_preco !== false));
      } catch (e) {
        console.error("textos", e);
        return falha(502, "ia", "A IA não respondeu agora. Você pode escrever o texto ou tentar de novo.");
      }
    }
    if (corpo.acao === "ligar" || corpo.acao === "pausar") {
      const { data: a } = await db.from("trafego_anuncios").select("*").eq("empresa_id", empresa).eq("id", String(corpo.id ?? "")).maybeSingle();
      if (!a) return falha(404, "anuncio", "Anúncio não encontrado.");
      return await (corpo.acao === "ligar" ? ligar : pausar)(db, linha, a);
    }
    if (corpo.acao === "criar") return await criar(db, empresa, linha, corpo);
    return falha(400, "acao", "Ação desconhecida.");
  } catch (e) {
    const x = explicar(e);
    console.error("trafego", corpo.acao, (e as ErroMeta).codigo ?? "", (e as ErroMeta).sub ?? "", (e as Error).message);
    return falha(400, x.erro, x.mensagem);
  }
}
