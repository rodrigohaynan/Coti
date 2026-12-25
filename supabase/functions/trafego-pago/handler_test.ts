// deno-lint-ignore-file no-explicit-any
import { deepStrictEqual as igual, ok as assert } from "node:assert";
import { BancoFalso } from "../_shared/teste/banco_falso.ts";
Deno.env.set("WA_GRAPH_BASE", "https://graph.teste");
const { tratar, alertaDaConta } = await import("./handler.ts");
const { avaliar, auditar } = await import("./auditoria.ts");
const { anteriores, semInvencao } = await import("./redator.ts");

const opcoes = { sanitizeOps: false, sanitizeResources: false };
/** Meta de mentira: guarda o que foi pedido e responde pelo fim do caminho. */
async function comMeta(respostas: (caminho: string, corpo: any, metodo: string) => any, fn: (pedidos: any[]) => Promise<void>) {
  const pedidos: any[] = [], original = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any = {}) => {
    const caminho = String(url).replace(/^https:\/\/graph\.teste\/v[\d.]+\//, "").split("?")[0], corpo = init.body ? JSON.parse(init.body) : null, metodo = init.method ?? "GET";
    pedidos.push({ metodo, caminho, corpo });
    const r = respostas(caminho, corpo, metodo);
    return r?.error ? Response.json(r, { status: 400 }) : Response.json(r ?? {});
  }) as any;
  try {
    await fn(pedidos);
  } finally {
    globalThis.fetch = original;
  }
}
const banco = () => {
  const db = new BancoFalso();
  db.linhas("empresas").push({ id: "emp", config: { site: "https://site.com.br" } });
  db.linhas("imoveis").push({ id: "im1", empresa_id: "emp", codigo: "118", titulo: "Casa com 2 suítes", cidade: "Campo Grande", uf: "MS" });
  db.linhas("trafego_contas").push({ empresa_id: "emp", access_token: "tok", dados: { conta_id: "77", moeda: "BRL", pagina_id: "55", instagram_id: "99" } });
  return db;
};
const cidades = { data: [{ key: "1", name: "Campo Grande", region: "Rio Grande do Norte", country_code: "BR" }, { key: "2", name: "Campo Grande", region: "Mato Grosso do Sul", country_code: "BR" }] };
const normal = (c: string): any => {
  if (c === "search") return cidades;
  if (c.endsWith("adimages")) return { images: { bytes: { hash: "abc" } } };
  return { id: c.split("/").pop() + "1" };
};
const pedido = { empresa_id: "emp", acao: "criar", imovel_id: "im1", destino: "direct", diaria: 20, dias: 7, idade_min: 25, raio: 0, formato: "feed", legenda: "Oi", titulo: "Casa", imagem: "QUJD" };

Deno.test({ name: "tráfego: cria tudo pausado, na cidade do estado certo e só no Instagram", ...opcoes, fn: async () => {
  const db = banco();
  await comMeta(normal, async (p) => {
    igual((await tratar(db as any, "atendente", pedido)).status, 403);
    igual((await tratar(db as any, "dono", { ...pedido, diaria: 2 })).dados.erro, "dados");
    igual((await tratar(db as any, "dono", { ...pedido, dias: 90 })).dados.erro, "dados");
    igual((await tratar(db as any, "dono", { ...pedido, imovel_id: "outro" })).status, 404);
    igual(p.length, 0);
    const r = await tratar(db as any, "dono", pedido);
    igual(r.status, 200);
    const de = (fim: string) => p.find((x) => x.caminho.endsWith(fim)).corpo;
    igual([de("campaigns").status, de("adsets").status, de("/ads").status], ["PAUSED", "PAUSED", "PAUSED"]);
    igual(de("adsets").targeting.geo_locations.cities, [{ key: "2" }]);
    igual(de("adsets").targeting.publisher_platforms, ["instagram"]);
    igual([de("adsets").daily_budget, de("adsets").destination_type], [2000, "INSTAGRAM_DIRECT"]);
    const fim = Date.parse(de("adsets").end_time) - Date.now();
    assert(Math.abs(fim - 7 * 86400000) < 5000);
    assert(JSON.stringify(de("adcreatives")).includes("código 118"));
    assert(r.dados.link.includes("act=77") && r.dados.link.includes("campaigns1"));
    igual(db.linhas("trafego_anuncios").length, 1);
  });
} });

Deno.test({ name: "tráfego: destino site leva à página do imóvel; publicação usa o post pronto", ...opcoes, fn: async () => {
  await comMeta(normal, async (p) => {
    await tratar(banco() as any, "dono", { ...pedido, destino: "site", raio: 40 });
    igual(p.find((x) => x.caminho.endsWith("campaigns")).corpo.objective, "OUTCOME_TRAFFIC");
    igual(p.find((x) => x.caminho.endsWith("adcreatives")).corpo.object_story_spec.link_data.link, "https://site.com.br/imovel/118");
    p.length = 0;
    await tratar(banco() as any, "dono", { ...pedido, imagem: undefined, publicacao_id: "123456789" });
    assert(!p.some((x) => x.caminho.endsWith("adimages")));
    igual(p.find((x) => x.caminho.endsWith("adcreatives")).corpo.source_instagram_media_id, "123456789");
  });
} });

Deno.test({ name: "tráfego: erro no meio apaga a campanha e explica o app em desenvolvimento", ...opcoes, fn: async () => {
  const db = banco();
  await comMeta((c, _b, m) => (c.endsWith("adcreatives") && m === "POST" ? { error: { code: 100, error_subcode: 1885183, message: "x" } } : normal(c)), async (p) => {
    const r = await tratar(db as any, "dono", pedido);
    igual([r.status, r.dados.erro], [400, "app_dev"]);
    assert(p.some((x) => x.metodo === "DELETE" && x.caminho === "campaigns1"));
    igual(db.linhas("trafego_anuncios").length, 0);
  });
} });

Deno.test({ name: "tráfego: sem a saudação quando a Meta não aceita", ...opcoes, fn: async () => {
  await comMeta((c, b) => (c.endsWith("adcreatives") && b.object_story_spec.link_data.page_welcome_message ? { error: { code: 100, message: "Invalid page_welcome_message" } } : normal(c)), async (p) => {
    igual((await tratar(banco() as any, "dono", pedido)).status, 200);
    igual(p.filter((x) => x.caminho.endsWith("adcreatives")).length, 2);
    assert(!p.some((x) => x.metodo === "DELETE"));
  });
} });

Deno.test({ name: "tráfego: conectar confere permissões e escolhe a Página do Instagram do CRM", ...opcoes, fn: async () => {
  const db = banco();
  db.tabelas.trafego_contas = [];
  db.linhas("canais_whatsapp").push({ empresa_id: "emp", tipo: "instagram", ativo: true, numero_exibicao: "@rodrigo" });
  let perms = ["ads_management"], contas = [{ account_id: "77", name: "Conta A", currency: "BRL" }, { account_id: "78", name: "Conta B", currency: "BRL" }];
  const meta = (c: string) =>
    c === "me/permissions" ? { data: perms.map((permission) => ({ permission, status: "granted" })) }
      : c === "me/adaccounts" ? { data: contas }
      : c === "me/accounts" ? { data: [{ id: "1", name: "Outra", instagram_business_account: { id: "8", username: "outra" } }, { id: "55", name: "Rodrigo", instagram_business_account: { id: "99", username: "Rodrigo" } }] }
      : {};
  await comMeta(meta, async () => {
    const pedir = (x: any = {}) => tratar(db as any, "dono", { empresa_id: "emp", acao: "conectar", token: "t", ...x });
    assert((await pedir()).dados.mensagem.includes("pages_show_list"));
    perms = ["ads_management", "pages_show_list", "pages_read_engagement"];
    igual((await pedir()).dados.escolher.pagina_id, "55");
    igual(db.linhas("trafego_contas").length, 0);
    const r = await pedir({ conta_id: "78" });
    igual([r.dados.conta.conta_id, r.dados.conta.pagina_id], ["78", "55"]);
    contas = [];
    igual((await pedir()).dados.erro, "conta");
    const s = await tratar(db as any, "dono", { empresa_id: "emp", acao: "situacao" });
    assert(!JSON.stringify(s.dados).includes("access_token"));
  });
} });

Deno.test("tráfego: avisa o que impede a conta de veicular", () => {
  const boa = { account_status: 1, spend_cap: "0", amount_spent: "18763", funding_source: "1" };
  igual(alertaDaConta(boa), null);
  assert(alertaDaConta({ ...boa, spend_cap: "18763" })!.includes("limite de gastos"));
  assert(alertaDaConta({ ...boa, spend_cap: "18763", is_prepay_account: true })!.includes("sem saldo"));
  assert(alertaDaConta({ ...boa, account_status: 3 })!.includes("pagamento pendente"));
  assert(alertaDaConta({ ...boa, funding_source: undefined })!.includes("forma de pagamento"));
});

Deno.test({ name: "tráfego: coloca no ar com a campanha por último e não estica o prazo de quem já rodou", ...opcoes, fn: async () => {
  const db = banco();
  db.linhas("trafego_anuncios").push({ id: "a1", empresa_id: "emp", conta_id: "77", campanha_id: "cp", conjunto_id: "cj", anuncio_id: "an", resumo: { dias: 5 }, criado_em: new Date(Date.now() - 2 * 86400000).toISOString() });
  let conta: any = { account_status: 1, funding_source: "1" }, gasto = "0";
  const meta = (c: string, b: any) => (c.startsWith("act_") ? conta : c === "cp" && !b ? { insights: { data: [{ spend: gasto }] } } : {});
  const pedir = (acao: string, id = "a1", papel = "dono") => tratar(db as any, papel, { empresa_id: "emp", acao, id });
  await comMeta(meta, async (p) => {
    const escritos = () => p.filter((x) => x.metodo === "POST").map((x) => [x.caminho, x.corpo.status]);
    igual((await pedir("ligar", "a1", "atendente")).status, 403);
    igual((await pedir("ligar", "outro")).status, 404);
    conta = { account_status: 1, is_prepay_account: true, spend_cap: "10", amount_spent: "10" };
    igual((await pedir("ligar")).dados.erro, "conta");
    igual(escritos(), []);
    conta = { account_status: 1, funding_source: "1" };
    const r = await pedir("ligar");
    igual(escritos(), [["cj", "ACTIVE"], ["an", "ACTIVE"], ["cp", "ACTIVE"]]);
    assert(Math.abs(Date.parse(r.dados.fim) - Date.now() - 5 * 86400000) < 5000); // 5 dias a partir de agora
    p.length = 0;
    igual((await pedir("pausar")).status, 200);
    igual(escritos(), [["cp", "PAUSED"]]);
    const de_novo = await pedir("ligar");
    igual(de_novo.dados.fim, r.dados.fim);
    assert(!p.some((x) => x.corpo?.end_time));
    // Ligado pelo Gerenciador: já gastou, então vale o prazo original
    db.linhas("trafego_anuncios")[0].resumo = { dias: 5 };
    gasto = "12.5";
    assert(Math.abs(Date.parse((await pedir("ligar")).dados.fim) - Date.now() - 3 * 86400000) < 5000);
    db.linhas("trafego_anuncios")[0].resumo = { dias: 1 };
    igual((await pedir("ligar")).dados.erro, "terminou");
  });
} });

const versao = (nome: string, gasto: number, conversas: number, x: any = {}) => ({ id: "ad" + nome, nome, situacao: "No ar", gasto, conversas, cliques: conversas * 3, impressoes: 900, ...x });
const resultado = (...versoes: any[]) => ({ situacao: "No ar", versoes, frequencia: 1.2, ...["gasto", "conversas", "cliques"].reduce((o, k) => ({ ...o, [k]: versoes.reduce((s, v) => s + v[k], 0) }), {}) });
const R20 = { destino: "direct", diaria: 20, dias: 7 };

Deno.test("auditoria: só conclui com gasto suficiente e diferença clara", () => {
  const tipos = (r: any, crm?: any) => avaliar(r, R20, crm).sugestoes.map((s) => s.tipo + (s.versao ?? ""));
  igual(tipos(resultado(versao("A", 8, 0))), []); // cedo demais
  igual(tipos(resultado(versao("A", 30, 6), versao("B", 25, 1))), ["pausar_versaoadB"]);
  igual(tipos(resultado(versao("A", 30, 6), versao("B", 9, 0))), []); // B quase não apareceu
  igual(tipos(resultado(versao("A", 30, 5), versao("B", 30, 4))), []); // parecidas
  igual(tipos(resultado(versao("A", 30, 2), versao("B", 30, 0))), []); // poucos resultados para decidir
  igual(tipos(resultado(versao("A", 30, 6), versao("B", 25, 0, { situacao: "Pausado" }))), []); // já pausada
  igual(tipos(resultado(versao("A", 25, 0, { cliques: 12 }))), ["nova_versao"]); // tocam e ninguém chama
  igual(tipos(resultado(versao("A", 32, 0), versao("B", 3, 0))), ["pausar_versaoadA"]); // dá vez à nova
  igual(tipos(resultado(versao("A", 32, 0, { situacao: "Pausado" }), versao("B", 19, 0))), []); // a nova ainda está em teste
  igual(tipos(resultado(versao("A", 32, 0, { situacao: "Pausado" }), versao("B", 21, 0))), ["pausar_anuncio"]);
  igual(tipos(resultado(versao("A", 81, 0))), ["pausar_anuncio"]); // teto, mesmo sem ter trocado
  igual(avaliar(resultado(versao("A", 52, 0)), { ...R20, formato: "publicacao" }).sugestoes.map((s) => s.tipo), ["pausar_anuncio"]);
  igual(avaliar(resultado(versao("A", 25, 0)), { ...R20, fim: new Date(Date.now() + 3600000).toISOString() }).sugestoes, []); // acaba hoje
  igual(tipos(resultado(versao("A", 40, 8, { cliques: 24 })), { contatos: 6, qualificados: 0, visitas: 0 }), ["dica"]);
});

Deno.test({ name: "auditoria: sugere sem mexer; no automático pausa a pior e nunca aumenta verba", ...opcoes, fn: async () => {
  const db = banco();
  const linha = db.linhas("trafego_contas")[0];
  db.linhas("trafego_anuncios").push({
    id: "a1", empresa_id: "emp", imovel_id: "im1", conta_id: "77", campanha_id: "cp", conjunto_id: "cj", anuncio_id: "adA", criado_em: new Date(Date.now() - 86400000).toISOString(),
    resumo: { ...R20, versoes: [{ id: "adA", nome: "A", texto: "a" }, { id: "adB", nome: "B", texto: "b" }] },
  });
  db.linhas("trafego_anuncios").push({ id: "a0", empresa_id: "emp", campanha_id: "velha", anuncio_id: "x", resumo: R20, criado_em: "2026-01-01" });
  db.linhas("conversas").push({ id: "c1", contato_id: "k1" });
  db.linhas("mensagens").push({ conversa_id: "c1", empresa_id: "emp", direcao: "entrada", texto: "Olá! Tenho interesse no imóvel código 118.", criado_em: new Date().toISOString() });
  db.linhas("contatos").push({ id: "k1", empresa_id: "emp", cliente_id: "f1" });
  db.linhas("crm_clientes").push({ id: "f1", empresa_id: "emp", contato_id: "k1", etapa: "Visita agendada" });
  const ins = (spend: string, c: string) => ({ data: [{ spend, impressions: "900", inline_link_clicks: "30", actions: [{ action_type: "onsite_conversion.messaging_conversation_started_7d", value: c }] }] });
  let b = "ACTIVE";
  const meta = (_c: string, corpo: any) => corpo ? {} : _c === "velha" ? { error: { code: 100, message: "does not exist" } } : { effective_status: "ACTIVE", insights: { data: [{ reach: "700", frequency: "1.3" }] }, ads: { data: [{ id: "adA", effective_status: "ACTIVE", insights: ins("30", "6") }, { id: "adB", effective_status: b, insights: ins("25", "1") }] } };
  await comMeta(meta, async (p) => {
    const escritos = () => p.filter((x) => x.metodo === "POST").map((x) => [x.caminho, x.corpo]);
    await auditar(db as any, linha);
    const a = () => db.linhas("trafego_anuncios").find((x) => x.id === "a1")!;
    igual(escritos(), []);
    igual([a().auditoria.sugestoes[0].versao, a().auditoria.crm], ["adB", { contatos: 1, qualificados: 1, visitas: 0 }]);
    igual((await tratar(db as any, "dono", { empresa_id: "emp", acao: "aplicar", id: "a1", tipo: "pausar_anuncio" })).status, 404);
    igual((await tratar(db as any, "dono", { empresa_id: "emp", acao: "aplicar", id: "a1", tipo: "pausar_versao" })).status, 200);
    igual(escritos(), [["adB", { status: "PAUSED" }]]);
    igual([a().auditoria.sugestoes.length, a().resumo.pausadas], [0, ["adB"]]);
    p.length = 0;
    await tratar(db as any, "dono", { empresa_id: "emp", acao: "auto", valor: true });
    a().resumo.pausadas = [];
    await auditar(db as any, db.linhas("trafego_contas")[0]);
    igual(escritos(), [["adB", { status: "PAUSED" }]]);
    igual(a().auditoria.feitas.length, 2);
    b = "PAUSED";
    p.length = 0;
    await auditar(db as any, db.linhas("trafego_contas")[0]);
    igual(escritos(), []);
  });
} });

Deno.test({ name: "tráfego: duas versões no mesmo conjunto, com interesses de compra ou aluguel", ...opcoes, fn: async () => {
  const db = banco();
  await comMeta(normal, async (p) => {
    igual((await tratar(db as any, "dono", { ...pedido, legenda_b: "Outro texto", imagem_b: "REVG" })).status, 200);
    const de = (fim: string) => p.filter((x) => x.caminho.endsWith(fim)).map((x) => x.corpo);
    igual([de("adsets").length, de("adimages").length, de("/ads").length], [1, 2, 2]);
    igual(de("adcreatives").map((c) => c.object_story_spec.link_data.message), ["Oi", "Outro texto"]);
    igual(de("adsets")[0].daily_budget, 2000);
    const ints = de("adsets")[0].targeting.flexible_spec[0].interests.map((i: any) => i.name);
    assert(ints.includes("Investimento imobiliário") && !ints.includes("Aluguel (imóveis)"));
    igual(db.linhas("trafego_anuncios")[0].resumo.versoes.map((v: any) => v.nome), ["A", "B"]);
    p.length = 0;
    db.linhas("imoveis")[0].finalidade = "aluguel";
    await tratar(db as any, "dono", { ...pedido, interesses: false });
    igual(de("adsets")[0].targeting.flexible_spec, undefined);
  });
} });

Deno.test("redator: aprende só com texto que teve resultado, do mais barato ao mais caro", () => {
  const x = (id: string, gasto: number, conversas: number) => ({ resumo: { destino: "direct", versoes: [{ id, texto: "texto " + id }] }, auditoria: { versoes: [{ id, gasto, conversas }] } });
  const r = anteriores([x("caro", 90, 3), x("barato", 20, 5), x("pouco", 5, 1), { resumo: {}, auditoria: null }]);
  igual(r.map((t) => t.split("\n")[1]), ["texto barato", "texto caro"]);
});

Deno.test({ name: "tráfego: interesse aposentado não derruba o anúncio", ...opcoes, fn: async () => {
  await comMeta((c, b) => (c.endsWith("adsets") && b.targeting.flexible_spec ? { error: { code: 100, error_subcode: 1870247, message: "x" } } : normal(c)), async (p) => {
    igual((await tratar(banco() as any, "dono", pedido)).status, 200);
    igual(p.filter((x) => x.caminho.endsWith("adsets")).length, 2);
    assert(!p.some((x) => x.metodo === "DELETE"));
  });
} });

Deno.test("redator: barra número que não existe na ficha", () => {
  const ficha = JSON.stringify({ valor: 640000, descricao: "Terreno de 250 m², entrada de R$ 30.000" });
  assert(semInvencao("Por R$ 640.000, com 250 m² e 3 quartos", ficha));
  assert(semInvencao("Por R$ 640 mil", ficha));
  assert(!semInvencao("Só R$ 540.000", ficha));
  assert(!semInvencao("Parcelas em 48 vezes", ficha));
});

Deno.test({ name: "auditoria: nova versão mantém foto, público e verba, e só vai ao ar com aprovação", ...opcoes, fn: async () => {
  const db = banco();
  db.linhas("trafego_anuncios").push({
    id: "a1", empresa_id: "emp", imovel_id: "im1", conta_id: "77", campanha_id: "cp", conjunto_id: "cj", anuncio_id: "adA", criado_em: new Date(Date.now() - 86400000).toISOString(), resumo: R20,
    auditoria: { sugestoes: [{ tipo: "nova_versao", texto: "x", novo: "Texto novo" }] },
  });
  const spec = { page_id: "55", link_data: { message: "velho", image_hash: "abc", picture: "https://x", page_welcome_message: { a: 1 } } };
  const meta = (c: string, b: any) => b ? { id: c.split("/").pop() + "1" } : c === "adA" ? { name: "Imóvel 118", creative: { object_story_spec: spec } }
    : { effective_status: "ACTIVE", insights: { data: [{}] }, ads: { data: [{ id: "adA", effective_status: "ACTIVE", insights: { data: [{ spend: "25", impressions: "2100", inline_link_clicks: "30" }] } }] } };
  await comMeta(meta, async (p) => {
    const a = () => db.linhas("trafego_anuncios")[0], escritos = () => p.filter((x) => x.metodo === "POST");
    await auditar(db as any, db.linhas("trafego_contas")[0]);
    igual([escritos().length, a().auditoria.sugestoes[0].novo], [0, "Texto novo"]); // não reescreve a cada leitura
    igual((await tratar(db as any, "dono", { empresa_id: "emp", acao: "aplicar", id: "a1", tipo: "nova_versao" })).status, 200);
    igual(escritos().map((x) => x.caminho), ["act_77/adcreatives", "act_77/ads"]);
    igual(escritos()[0].corpo.object_story_spec.link_data, { message: "Texto novo", image_hash: "abc", page_welcome_message: { a: 1 } });
    igual([escritos()[1].corpo.adset_id, escritos()[1].corpo.name], ["cj", "Imóvel 118 · B"]);
    igual(a().resumo.versoes.map((v: any) => v.nome), ["A", "B"]);
  });
} });
