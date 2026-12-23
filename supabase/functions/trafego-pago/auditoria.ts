// Lê os resultados na Meta, cruza com o CRM e diz o que fazer.
// Nunca aumenta gasto: a única ação possível é pausar, e só sozinha se a pessoa ligou "auto".
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { avisar } from "../_shared/avisos.ts";
import { meta } from "./meta.ts";

// deno-lint-ignore no-explicit-any
type Qualquer = any;
export interface Versao {
  id: string;
  nome: string;
  situacao: string;
  gasto: number;
  impressoes: number;
  cliques: number;
  conversas: number;
}
export interface Sugestao {
  tipo: "pausar_versao" | "pausar_anuncio" | "dica";
  texto: string;
  versao?: string;
}
export const SITUACAO: Record<string, string> = {
  ACTIVE: "No ar", PAUSED: "Pausado", CAMPAIGN_PAUSED: "Pausado", ADSET_PAUSED: "Pausado", PENDING_REVIEW: "Em análise", IN_PROCESS: "Em análise", PREAPPROVED: "Em análise",
  DISAPPROVED: "Reprovado", WITH_ISSUES: "Com problema", PENDING_BILLING_INFO: "Falta pagamento", ARCHIVED: "Arquivado", DELETED: "Apagado",
};
export const versoesDe = (a: Qualquer): { id: string; nome: string }[] => a.resumo?.versoes ?? [{ id: a.anuncio_id, nome: "A" }];
const n = (x: unknown) => Number(x ?? 0) || 0;
const reais = (v: number) => `R$ ${v.toFixed(2).replace(".", ",")}`;

/** Resultado atual de cada anúncio, por versão. Devolve um mapa pelo id da campanha. */
export async function lerResultados(token: string, anuncios: Qualquer[]): Promise<Map<string, Qualquer>> {
  const mapa = new Map<string, Qualquer>();
  if (!anuncios.length) return mapa;
  const dados = "insights.date_preset(maximum){spend,reach,impressions,frequency,inline_link_clicks,actions}";
  const campos = `effective_status,${dados},ads{id,effective_status,${dados}}`;
  // Uma consulta por campanha: a consulta em lote (?ids=) deixou de existir na v26 da API
  const lidas = await Promise.allSettled(anuncios.map((a) => meta(`${a.campanha_id}?fields=${encodeURIComponent(campos)}`, token)));
  const falhas = lidas.filter((x) => x.status === "rejected") as PromiseRejectedResult[];
  if (falhas.length === lidas.length) throw falhas[0].reason;
  for (const [k, a] of anuncios.entries()) {
    const lida = lidas[k];
    if (lida.status === "rejected") {
      console.error("campanha", a.campanha_id, lida.reason?.message); // apagada no Gerenciador, por exemplo
      continue;
    }
    const c = lida.value;
    const versoes: Versao[] = versoesDe(a).map((v) => {
      const m = c.ads?.data?.find((x: Qualquer) => x.id === v.id), i = m?.insights?.data?.[0];
      return {
        ...v, situacao: SITUACAO[m?.effective_status] ?? m?.effective_status ?? "Apagado",
        gasto: n(i?.spend), impressoes: n(i?.impressions), cliques: n(i?.inline_link_clicks),
        conversas: n(i?.actions?.find((x: Qualquer) => x.action_type === "onsite_conversion.messaging_conversation_started_7d")?.value),
      };
    });
    const tot = c.insights?.data?.[0], soma = (k: "gasto" | "cliques" | "conversas") => Math.round(versoes.reduce((s, v) => s + v[k], 0) * 100) / 100;
    const situacao = c.effective_status === "ACTIVE" ? ["No ar", "Em análise"].find((s) => versoes.some((v) => v.situacao === s)) ?? versoes[0].situacao : SITUACAO[c.effective_status] ?? c.effective_status;
    mapa.set(a.campanha_id, { situacao, versoes, gasto: soma("gasto"), cliques: soma("cliques"), conversas: soma("conversas"), alcance: n(tot?.reach), frequencia: n(tot?.frequency) });
  }
  return mapa;
}

/** Quem chegou pelo anúncio (a conversa começa com a frase pronta) e até onde foi no CRM. */
export async function contatosDoAnuncio(db: SupabaseClient, a: Qualquer, codigo: string) {
  const zero = { contatos: 0, qualificados: 0, visitas: 0 };
  if (!codigo) return zero;
  const { data: msgs } = await db.from("mensagens").select("conversa_id").eq("empresa_id", a.empresa_id).eq("direcao", "entrada")
    .ilike("texto", `%interesse no imóvel código ${codigo}.%`).gt("criado_em", a.criado_em).limit(500);
  const conversas = [...new Set(((msgs ?? []) as Qualquer[]).map((m) => m.conversa_id))];
  if (!conversas.length) return zero;
  const { data: cs } = await db.from("conversas").select("contato_id").in("id", conversas);
  const contatos = [...new Set(((cs ?? []) as Qualquer[]).map((c) => c.contato_id))];
  const { data: fichas } = await db.from("crm_clientes").select("id, etapa").eq("empresa_id", a.empresa_id).in("contato_id", contatos);
  const lista = (fichas ?? []) as Qualquer[];
  const { data: vs } = lista.length ? await db.from("crm_visitas").select("cliente_id, status").in("cliente_id", lista.map((f) => f.id)).gt("criado_em", a.criado_em) : { data: [] };
  return {
    contatos: contatos.length,
    qualificados: lista.filter((f) => !["Novo contato", "Perdido"].includes(f.etapa)).length,
    visitas: new Set(((vs ?? []) as Qualquer[]).filter((v) => v.status !== "Cancelada").map((v) => v.cliente_id)).size,
  };
}

/** Regras da auditoria. Só conclui algo quando já houve gasto suficiente para comparar. */
export function avaliar(r: Qualquer, resumo: Qualquer, crm = { contatos: 0, qualificados: 0, visitas: 0 }): { nota: string; sugestoes: Sugestao[] } {
  const site = resumo.destino === "site", chave = site ? "cliques" : "conversas", dia = n(resumo.diaria) || 20;
  const coisa = (q: number) => `${q} ${site ? (q === 1 ? "clique" : "cliques") : q === 1 ? "conversa" : "conversas"}`;
  const total = r[chave] as number, sugestoes: Sugestao[] = [];
  if (r.situacao === "Reprovado") return { nota: "A Meta reprovou o anúncio. Veja o motivo em Detalhes.", sugestoes };
  if (r.gasto < dia) return { nota: r.gasto ? "Ainda é cedo: espere passar o primeiro dia de gasto para avaliar." : "Ainda sem gasto.", sugestoes };
  const nota = total ? `${coisa(total)}, ${reais(r.gasto / total)} cada.` : `${reais(r.gasto)} gastos e nenhum${site ? " clique" : "a conversa"}.`;

  const ativas = (r.versoes as Versao[]).filter((v) => v.situacao === "No ar");
  if (ativas.length === 2) {
    const custo = (v: Versao) => (v[chave as "cliques"] ? v.gasto / v[chave as "cliques"] : Infinity);
    const [boa, ruim] = [...ativas].sort((x, y) => custo(x) - custo(y) || y.gasto - x.gasto);
    const b = boa[chave as "cliques"], p = ruim[chave as "cliques"];
    // A pior precisa ter gasto de verdade; pouca exposição não é resultado ruim
    if (b >= 3 && ruim.gasto >= dia && (p === 0 || custo(ruim) >= 2 * custo(boa))) {
      sugestoes.push({
        tipo: "pausar_versao", versao: ruim.id,
        texto: `A versão ${boa.nome} rende mais (${coisa(b)}, ${reais(custo(boa))} cada) que a ${ruim.nome} (${p ? `${coisa(p)}, ${reais(custo(ruim))} cada` : `nenhum resultado com ${reais(ruim.gasto)}`}). Pausar a ${ruim.nome} concentra a mesma verba na melhor.`,
      });
    }
  }
  if (r.situacao === "No ar" && total === 0 && r.gasto >= 2.5 * dia) {
    sugestoes.push({ tipo: "pausar_anuncio", texto: `Já gastou ${reais(r.gasto)} sem nenhum${site ? " clique" : "a conversa"}. Melhor pausar e refazer com outra foto e outro texto.` });
  }
  const vistas = (r.versoes as Versao[]).reduce((s, v) => s + v.impressoes, 0);
  if (vistas >= 2000 && r.cliques / vistas < 0.005) sugestoes.push({ tipo: "dica", texto: "Muita gente vê e pouca toca. A foto principal é o que mais muda isso: no próximo, abra com a mais bonita." });
  if (r.frequencia >= 3.5) sugestoes.push({ tipo: "dica", texto: `Cada pessoa já viu ${r.frequencia.toFixed(1).replace(".", ",")} vezes. No próximo, aumente a região ou troque a arte.` });
  if (crm.contatos >= 5 && !crm.qualificados) sugestoes.push({ tipo: "dica", texto: "Chega gente, mas ninguém avança no funil. Deixe preço e forma de pagamento claros no texto para atrair quem pode comprar." });
  return { nota, sugestoes };
}

/** Executa uma sugestão de pausa. */
export async function aplicar(db: SupabaseClient, token: string, a: Qualquer, s: Sugestao) {
  if (s.tipo === "pausar_versao" && versoesDe(a).some((v) => v.id === s.versao)) {
    await meta(s.versao!, token, { status: "PAUSED" });
    a.resumo = { ...a.resumo, pausadas: [...new Set([...(a.resumo?.pausadas ?? []), s.versao])] };
    await db.from("trafego_anuncios").update({ resumo: a.resumo }).eq("id", a.id);
  } else if (s.tipo === "pausar_anuncio") await meta(a.campanha_id, token, { status: "PAUSED" });
}

export async function auditar(db: SupabaseClient, linha: Qualquer): Promise<void> {
  const { data } = await db.from("trafego_anuncios").select("*").eq("empresa_id", linha.empresa_id).order("criado_em", { ascending: false }).limit(25);
  const lista = (data ?? []) as Qualquer[];
  const resultados = await lerResultados(linha.access_token, lista);
  const { data: imoveis } = await db.from("imoveis").select("id, codigo, titulo").eq("empresa_id", linha.empresa_id);
  for (const a of lista) {
    const r = resultados.get(a.campanha_id);
    if (!r || (r.situacao !== "No ar" && a.auditoria?.situacao === r.situacao)) continue; // parado e já registrado
    const imovel = ((imoveis ?? []) as Qualquer[]).find((i) => i.id === a.imovel_id);
    const crm = await contatosDoAnuncio(db, a, imovel?.codigo ?? "");
    const { nota, sugestoes } = avaliar(r, a.resumo ?? {}, crm);
    const feitas: Qualquer[] = a.auditoria?.feitas ?? [], restantes: Sugestao[] = [];
    for (const s of sugestoes) {
      if (s.tipo === "dica" || !linha.dados?.auto) {
        restantes.push(s);
        continue;
      }
      try {
        await aplicar(db, linha.access_token, a, s);
        feitas.push({ em: new Date().toISOString(), texto: s.texto });
        await avisar(db, linha.empresa_id, { titulo: s.tipo === "pausar_versao" ? "Pausei uma versão do anúncio" : "Pausei um anúncio", texto: `${imovel?.titulo ?? "Imóvel"}: ${s.texto}` });
      } catch (e) {
        console.error("auditoria", a.id, e);
        restantes.push(s);
      }
    }
    const auditoria = { em: new Date().toISOString(), situacao: r.situacao, nota, sugestoes: restantes, feitas: feitas.slice(-5), crm, versoes: r.versoes };
    await db.from("trafego_anuncios").update({ auditoria }).eq("id", a.id);
  }
}
export async function auditarTudo(db: SupabaseClient) {
  const { data } = await db.from("trafego_contas").select("*");
  for (const linha of (data ?? []) as Qualquer[]) await auditar(db, linha).catch((e) => console.error("auditoria", linha.empresa_id, e));
}
