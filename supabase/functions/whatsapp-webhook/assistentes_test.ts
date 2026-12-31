// Assistentes jurídica e comercial, secretárias por pessoa e conector, de ponta a ponta com tudo simulado.
// deno-lint-ignore-file no-explicit-any
import { deepStrictEqual as igual, ok as assert } from "node:assert";
import { BancoFalso } from "../_shared/teste/banco_falso.ts";

Deno.env.set("WA_APP_SECRET", "segredo");
Deno.env.set("WA_GRAPH_BASE", "https://graph.teste");
Deno.env.set("WA_ATRASO_DIGITANDO", "0.01"); // 6 s viram 60 ms
const { tratarRequisicao } = await import("./handler.ts");
const { avisarPessoais } = await import("../_shared/lembretes.ts");
const { tratarAcao } = await import("../robo-ia/handler.ts");
const { assinar, enderecoPublico, lerFerramentas } = await import("../_shared/conector.ts");
const { retomarTudo } = await import("../_shared/retomada.ts");

let db: BancoFalso, tokenVencido = false;
let enviados: any[], pedidos: any[], avisos: any[], roteiro: any[], demora: number;
const texto = (t: string) => ({ stop_reason: "end_turn", content: [{ type: "text", text: t }], usage: { input_tokens: 10, output_tokens: 5 } });
const usa = (...u: [string, any][]) => ({
  stop_reason: "tool_use",
  usage: { input_tokens: 10, output_tokens: 5 },
  content: [
    { type: "thinking", thinking: "", signature: "abc" },
    ...u.map(([name, input], i) => ({ type: "tool_use", id: `t${i}`, name, input })),
  ],
});
const dia = (n: number) => {
  const d = new Date(Date.now() + n * 864e5);
  return d.toLocaleDateString("sv-SE", { timeZone: "America/Campo_Grande" });
};

let fluxosMeta = async (_u: string, init: any): Promise<Response> => Response.json(init?.method === "POST" ? { id: "F1", success: true, validation_errors: [] } : { data: [] });
let chamadas: any[] = [];
let pdf = async (_url: string): Promise<Response> => new Response("%PDF-1.7 pedido");
let guardados: any[] = [], recusaPdf = false;
let sistema = async (init: any): Promise<Response> => (chamadas.push(init), Response.json({}));
let n = 0;
const falsoFetch = async (url: any, init?: any) => {
  url = String(url);
  if (url.startsWith("https://api.anthropic.com/v1/messages")) {
    const c = JSON.parse(init.body);
    pedidos.push(structuredClone(c));
    if (demora) await new Promise((ok) => setTimeout(ok, demora));
    const r = roteiro.shift();
    if (!r) throw new Error("pedido a mais para a IA");
    const saida = typeof r === "function" ? r(c) : r;
    return saida instanceof Response ? saida : Response.json(saida);
  }
  if (url.includes(".teste.com.br/pdf/")) return await pdf(url);
  if (url.startsWith("https://sistema.teste.com.br/")) return await sistema(init);
  if (url.endsWith("/PNID/media")) {
    if (recusaPdf) return Response.json({ error: { message: "Media upload error", code: 131053 } }, { status: 400 });
    guardados.push({ tipo: init.headers["Content-Type"], produto: init.body.get("messaging_product"), nome: init.body.get("file").name, texto: await init.body.get("file").text() });
    return Response.json({ id: `ARQ${guardados.length}` });
  }
  if (/\/flows|\/publish$/.test(url)) return await fluxosMeta(url, init);
  if (url.includes("nominatim")) return Response.json([{ lat: "-20.5320476", lon: "-54.6131346", display_name: "Rua X, Tiradentes" }]);
  if (url.includes("groq.com")) return Response.json({ text: "quero marcar uma visita" });
  if (url.startsWith("https://fcm.googleapis.com/")) {
    avisos.push(init);
    return new Response("", { status: url.endsWith("/morto") ? 410 : 201 });
  }
  if (url.startsWith("https://graph.teste/")) {
    const id = url.split("/").pop()!;
    if (id.startsWith("midia-")) return Response.json({ url: `https://arquivo.teste/${id}` });
    const corpo = JSON.parse(init?.body ?? "{}");
    if (tokenVencido) return Response.json({ error: { message: "Authentication Error", code: 190 } }, { status: 401 });
    if (init?.method === "POST" && corpo.status !== "read") {
      enviados.push(corpo);
      return Response.json({ messages: [{ id: `out.${++n}` }] });
    }
  }
  if (url.startsWith("https://arquivo.teste/")) {
    const mime = url.includes("pdf") ? "application/pdf" : url.includes("audio") ? "audio/ogg; codecs=opus" : "image/jpeg";
    return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": mime } });
  }
  return Response.json({});
};

async function preparar(segmento = "imobiliario") {
  globalThis.fetch = falsoFetch as any;
  Deno.env.set("ANTHROPIC_API_KEY", "teste");
  Deno.env.set("GROQ_API_KEY", "teste");
  db = new BancoFalso();
  enviados = [], pedidos = [], avisos = [], roteiro = [], demora = 0;
  db.linhas("empresas").push({ id: "emp", nome: "Rodrigo Amaral Imóveis", segmento, config: {} });
  db.linhas("ia_empresas").push({ empresa_id: "emp" });
  for (const fone of ["6793131112", "6791249793"]) db.linhas("assistente_pessoas").push({ empresa_id: "emp", fone, nome: "Rodrigo Amaral", funcao: "negocio" });
  (db as any).storage = { from: () => ({ upload: (c: string) => (fotosSalvas.push(c), Promise.resolve({ error: null })), getPublicUrl: (c: string) => ({ data: { publicUrl: `https://pub/${c}` } }) }) };
  db.linhas("crm_clientes").push({ id: "cl", empresa_id: "emp", nome: "Danilo Freitas", telefone: "(67) 99999-0000", etapa: "Qualificado", dados: {} });
  db.linhas("canais_whatsapp").push({ id: "canal", tipo: "whatsapp", empresa_id: "emp", phone_number_id: "PNID", ativo: true });
  db.linhas("canais_segredos").push({ canal_id: "canal", access_token: "tok" });
  db.linhas("imoveis").push(
    { id: "im12", empresa_id: "emp", codigo: "12", titulo: "Casa no Tiradentes", finalidade: "venda", tipo: "Casa", bairro: "Tiradentes", cidade: "Campo Grande", valor: 450000, quartos: 3, foto_url: "https://f/1.jpg", ativo: true, crm: { photos: ["https://f/1.jpg", "https://f/2.jpg"], baths: 2 } },
    { id: "im13", empresa_id: "emp", codigo: "13", titulo: "Vendida", finalidade: "venda", tipo: "Casa", valor: 1, ativo: false },
  );
  const par = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const p256dh = b64(await crypto.subtle.exportKey("raw", par.publicKey));
  const auth = b64(crypto.getRandomValues(new Uint8Array(16)));
  db.linhas("avisos_aparelhos").push({ endpoint: "https://fcm.googleapis.com/fcm/send/vivo", empresa_id: "emp", p256dh, auth });
  return { par, p256dh, auth };
}
let seq = 0;
async function chega(msg: any, de = "556793131112") {
  const corpo = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ changes: [{ field: "messages", value: {
      metadata: { phone_number_id: "PNID" },
      contacts: [{ profile: { name: "Ana Souza" }, wa_id: de }],
      messages: [{ from: de, id: `in.${++seq}`, timestamp: (Date.now() / 1000).toFixed(3), ...(typeof msg === "string" ? { type: "text", text: { body: msg } } : msg) }],
    } }] }],
  });
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode("segredo"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const s = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(corpo)));
  const ass = "sha256=" + Array.from(s).map((b) => b.toString(16).padStart(2, "0")).join("");
  await tratarRequisicao(new Request("https://f/", { method: "POST", body: corpo, headers: { "x-hub-signature-256": ass } }), db as any);
}
const conversa = () => db.linhas("conversas")[0];
const fotosSalvas: string[] = [];
const textos = () => enviados.map((e) => e.text?.body ?? e.image?.caption ?? e.interactive?.body.text ?? "");
const ultimoTurno = (p: any) => p.messages.at(-1);
const opcoes = { sanitizeOps: false, sanitizeResources: false };

const resultados = (c: any) => ultimoTurno(c).content.filter((x: any) => x.type === "tool_result").map((x: any) => JSON.parse(x.content));


const CLIENTE = "556788887777", CHEFE = "556793131112", OUTRA = "556791249793";
async function escritorio(segmento = "juridico") {
  await preparar(segmento);
  Object.assign(db.linhas("empresas")[0], { nome: "Souza Advocacia", config: { ia: { nome: "Clara", corretor: "Dra. Marta Souza", conhecimento: "Rua A, 10. Família e trabalhista." } } });
  db.linhas("imoveis").length = 0;
  db.linhas("assistente_pessoas").splice(0, 9, { empresa_id: "emp", fone: "6793131112", nome: "Marta Souza", funcao: "negocio" }, { empresa_id: "emp", fone: "6791249793", nome: "Paulo Lima", funcao: "pessoal" });
}
const nomesDe = (p: any) => p.tools.map((t: any) => t.name);
const diaUtil = () => {
  for (let i = 2;; i++) if (![0, 6].includes(new Date(dia(i) + "T12:00:00Z").getUTCDay())) return dia(i);
};

Deno.test({ name: "jurídico: anota o caso, reserva consulta e avisa a advogada; nada de imóvel", ...opcoes, fn: async () => {
  await escritorio();
  roteiro = [texto("Oi, Marta.")];
  await chega("oi", CHEFE); // abre a janela de 24 horas da advogada
  enviados = [], pedidos = [];
  const d = diaUtil();
  roteiro = [
    usa(["anotar_caso", { nome: "Ana Souza", area: "Família", assunto: "Revisão de pensão", cidade: "Campo Grande/MS", outros: [{ campo: "Senha gov", valor: "123" }, { campo: "Profissão", valor: "Professora" }] }], ["consultar_agenda", { data: d }]),
    usa(["agendar_consulta", { data: d, hora: "09:00" }], ["agendar_consulta", { data: dia(2 + ((6 - new Date(dia(2) + "T12:00:00Z").getUTCDay() + 7) % 7)), hora: "09:00" }]),
    texto("Reservei para você. A Dra. Marta ainda confirma."),
  ];
  await chega("quero rever a pensão do meu filho", CLIENTE);
  const sys = pedidos[0].system[0].text;
  assert(sys.includes("Souza Advocacia") && sys.includes("não dá orientação jurídica") && sys.includes("Rua A, 10") && !/imóve|corretor/i.test(sys));
  assert(!nomesDe(pedidos[0]).some((x: string) => /imove|corretor|simulacao/.test(x)));
  const lead = db.linhas("leads")[0];
  igual([lead.etapa, lead.dados.area, lead.dados.nome_completo, lead.dados["Profissão"], lead.dados["Senha gov"]], ["consulta", "Família", "Ana Souza", "Professora", undefined]);
  igual(db.linhas("crm_visitas").map((v) => [v.data, v.hora, v.status]), [[d, "09:00", "A confirmar"]]); // sábado não é oferecido
  assert(avisos.length === 1);
  const paraEla = enviados.filter((e) => e.to === CHEFE).map((e) => e.text.body);
  assert(paraEla.length === 1 && paraEla[0].includes("Ana Souza") && paraEla[0].includes("Revisão de pensão"));

  // Urgência passa a conversa, sem prometer prazo
  enviados = [], roteiro = [usa(["chamar_advogado", { resumo: "Ana foi intimada para audiência amanhã.", motivo: "Audiência amanhã", urgente: true, humor: "aflito" }]), texto("Já avisei a Dra. Marta.")];
  await chega("tenho audiência amanhã!", CLIENTE);
  igual(db.linhas("conversas").find((k) => k.contato_id === db.linhas("contatos").find((x) => x.wa_id === CLIENTE)!.id)!.status, "aguardando");
  assert(enviados.some((e) => e.to === CHEFE && e.text.body.includes("URGENTE")) && lead.dados.urgente === "Sim");
} });

Deno.test({ name: "telefone de emergência dito antes da ferramenta sempre chega à pessoa", ...opcoes, fn: async () => {
  await escritorio();
  const comTexto = usa(["chamar_advogado", { resumo: "Violência em casa.", motivo: "Violência", urgente: true, humor: "aflito" }]);
  comTexto.content.splice(1, 0, { type: "text", text: "Sinto muito. Se você está em perigo, ligue 190 agora. O 180 também orienta." } as any);
  roteiro = [comTexto, texto("Já avisei a Dra. Marta. Ligue 180 se precisar.")];
  await chega("ele me bateu", CLIENTE);
  const t = textos().join("\n");
  assert(t.startsWith("Se você está em perigo, ligue 190 agora.") && t.match(/180/g)!.length === 1);
} });

Deno.test({ name: "jurídico: sem IA cai no roteiro; nunca puxa conversa parada", ...opcoes, fn: async () => {
  await escritorio();
  Deno.env.delete("ANTHROPIC_API_KEY");
  await chega("oi", CLIENTE);
  assert(enviados.length && !pedidos.length);
  Deno.env.set("ANTHROPIC_API_KEY", "teste");
  Object.assign(db.linhas("conversas")[0], { ultima_entrada_em: new Date(Date.now() - 23 * 3600_000).toISOString(), ultima_mensagem_em: new Date(Date.now() - 23 * 3600_000).toISOString() });
  await retomarTudo(db as any);
  igual(pedidos.length, 0);
} });

Deno.test({ name: "secretária do escritório confirma a consulta, vê o caso e não toca em imóvel", ...opcoes, fn: async () => {
  await escritorio();
  db.linhas("contatos").push({ id: "ka", empresa_id: "emp", wa_id: CLIENTE, nome: "Ana" });
  db.linhas("crm_clientes").push({ id: "ca", empresa_id: "emp", contato_id: "ka", nome: "Ana Souza", etapa: "Novo contato", dados: {} });
  db.linhas("leads").push({ id: "la", empresa_id: "emp", contato_id: "ka", etapa: "triagem", dados: { assunto: "Regulamentar visita dos filhos" }, criado_em: "2026-01-01" });
  db.linhas("crm_visitas").push({ id: "va", empresa_id: "emp", cliente_id: "ca", data: diaUtil(), hora: "09:00", duracao: 60, status: "A confirmar" });
  let r: any[] = [];
  const guarda = (p: any) => (c: any) => (r.push(...resultados(c)), p);
  roteiro = [
    usa(["ver_agenda", { de: dia(0), ate: dia(20) }], ["ver_cliente", { cliente_id: "ca" }], ["marcar_consulta", { consulta_id: "va" }], ["cadastrar_imovel", { titulo: "x" }], ["cancelar_consulta", { consulta_id: "va" }]),
    guarda(texto("Confirmada.")),
  ];
  await chega("confirma a Ana", CHEFE);
  igual(r[0].consultas[0].consulta_id, "va");
  igual(r[1].atendimento.assunto, "Regulamentar visita dos filhos"); // texto do cliente não é trocado
  assert(r[2].ok && r[2].feito.startsWith("Consulta alterada") && !r[2].aviso && r[3].erro && r[4].resumo.startsWith("Cancelar a consulta"));
  igual([db.linhas("crm_visitas")[0].status, db.linhas("leads")[0].etapa], ["Confirmada", "consulta"]);
  assert(pedidos[0].system[0].text.includes("Marta Souza") && !/imóve/i.test(pedidos[0].system[0].text + JSON.stringify(pedidos[0].tools)));
  r = [], roteiro = [usa(["confirmar", {}]), guarda(texto("Cancelada."))];
  await chega("pode cancelar", CHEFE);
  assert(r[0].feito.startsWith("Cancelada a consulta") && db.linhas("crm_visitas")[0].status === "Cancelada");
} });

Deno.test({ name: "vida pessoal: cada pessoa só vê o que é seu, e com equipe o aviso não vai aos outros aparelhos", ...opcoes, fn: async () => {
  await escritorio("geral");
  db.linhas("assistente_pessoas")[0].funcao = "pessoal";
  let r: any[] = [];
  const guarda = (p: any) => (c: any) => (r.push(...resultados(c)), p);
  roteiro = [usa(["anotar", { tipo: "lembrete", texto: "Remédio", data: dia(1), hora: "08:00" }], ["mudar_lista", { lista: "Compras", adicionar: ["Café"] }]), guarda(texto("Anotado."))];
  await chega("me lembra", OUTRA);
  assert(pedidos[0].system[0].text.includes("secretária pessoal de Paulo Lima"));
  r = [], roteiro = [usa(["procurar", {}], ["ver_listas", {}], ["concluir", { item_id: db.linhas("pessoal_itens")[0].id }]), guarda(texto("Nada."))];
  await chega("o que eu tenho?", CHEFE);
  igual([r[0].total, r[1].listas.length, !!r[2].erro], [0, 0, true]);
  db.linhas("membros").push({ empresa_id: "emp", user_id: "a" }, { empresa_id: "emp", user_id: "b" });
  db.linhas("pessoal_itens")[0].proximo = new Date(Date.now() - 1000).toISOString();
  enviados = [], avisos = [];
  await avisarPessoais(db as any);
  igual([enviados.map((e) => e.to), avisos.length], [[OUTRA], 0]);
} });

Deno.test({ name: "conector: só o dono liga, chamada assinada, telefone vem da Meta e o teste não grava", ...opcoes, fn: async () => {
  await escritorio("geral");
  Object.assign(db.linhas("empresas")[0], { nome: "Ever Clean" });
  chamadas = [];
  let segredo = "";
  sistema = async (init) => {
    const corpo = JSON.parse(init.body);
    if (init.headers["x-atende-assinatura"] !== await assinar(segredo, init.headers["x-atende-momento"], init.body)) return new Response("", { status: 401 });
    chamadas.push(corpo);
    if (corpo.acao === "apresentar") {
      return Response.json({ nome: "Pedidos Ever Clean", ferramentas: [
        { nome: "buscar_produtos", descricao: "Consulta produtos e o preço do cliente.", campos: { type: "object", properties: { busca: { type: "string" } } }, grava: false },
        { nome: "registrar_orcamento", descricao: "Registra um orçamento no sistema.", campos: { type: "object", properties: {} }, quem: "cliente" },
        { nome: "relatorio_vendas", descricao: "Vendas do dia, só para a equipe.", campos: { type: "object", properties: {} }, grava: false, quem: "equipe" },
        { nome: "Nome Ruim", descricao: "x" },
      ] });
    }
    return Response.json({ itens: [{ produto: "Papel toalha", preco: 89.9 }] });
  };
  const acao = (papel: string, corpo: any) => tratarAcao(db as any, "u", papel, { empresa_id: "emp", ...corpo });
  igual((await acao("admin", { acao: "conector_salvar", url: "https://sistema.teste.com.br/atende" })).status, 403);
  igual((await acao("dono", { acao: "conector_salvar", url: "http://10.0.0.1/x" })).status, 400);
  segredo = (await acao("dono", { acao: "conector_salvar", url: "https://sistema.teste.com.br/atende" })).dados.segredo;
  igual(segredo.length, 64);
  const lido = (await acao("dono", { acao: "conector" })).dados.conector;
  assert(!JSON.stringify(lido).includes(segredo) || db.linhas("conectores")[0].segredo === segredo);
  const certo = segredo;
  segredo = "outro";
  igual((await acao("dono", { acao: "conector_testar" })).status, 502);
  igual(db.linhas("conectores")[0].ativo, false);
  segredo = certo;
  igual((await acao("dono", { acao: "conector_testar" })).dados.ferramentas.length, 3);

  roteiro = [usa(["sistema_buscar_produtos", { busca: "papel" }], ["sistema_relatorio_vendas", {}]), (c: any) => (chamadas.push(resultados(c)), texto("O papel toalha sai por R$ 89,90."))];
  await chega("quanto tá o papel toalha?", CLIENTE);
  assert(nomesDe(pedidos[0]).includes("sistema_buscar_produtos") && !nomesDe(pedidos[0]).includes("sistema_relatorio_vendas"));
  const uso = chamadas.find((x) => x.acao === "usar");
  igual([uso.contato.telefone, uso.quem, uso.teste], [CLIENTE, "cliente", false]);
  igual([chamadas.filter((x) => x.acao === "usar").length, !!chamadas.at(-1)[1].erro], [1, true]); // a da equipe foi recusada

  // Teste no painel: consulta de verdade, mas não registra
  chamadas = [], roteiro = [usa(["sistema_buscar_produtos", {}], ["sistema_registrar_orcamento", {}]), texto("Registrado.")];
  const s = await acao("dono", { acao: "simular", mensagens: [{ de: "cliente", texto: "quero 10" }] });
  igual([s.status, chamadas.map((x) => x.ferramenta), chamadas[0].teste], [200, ["buscar_produtos"], true]);
  sistema = async () => new Response("", { status: 500 });
  roteiro = [usa(["sistema_buscar_produtos", {}]), (c: any) => (chamadas.push(resultados(c)), texto("Não consegui consultar agora."))];
  await chega("e o detergente?", CLIENTE);
  assert(chamadas.at(-1)[0].erro);
  // Trocar o endereço gera chave nova e desliga até testar de novo
  assert((await acao("dono", { acao: "conector_salvar", url: "https://outro.teste.com.br/" })).dados.segredo !== certo && !db.linhas("conectores")[0].ativo);
} });

Deno.test({ name: "conector: o PDF do sistema vai como documento, uma vez, e a IA sabe se foi", ...opcoes, fn: async () => {
  await escritorio("geral");
  const url = "https://sistema.teste.com.br/pdf/abc";
  let arquivos: any = [{ url, nome: "Pedido EC-25 / ../x.pdf" }];
  sistema = async (init) => Response.json({ pedido: "EC-25", pdf_do_pedido: url, recebido: JSON.parse(init.body).ferramenta, arquivos });
  db.linhas("conectores").push({ empresa_id: "emp", url: "https://sistema.teste.com.br/atende", segredo: "s", nome: "Loja", ativo: true, ferramentas: lerFerramentas([
    { nome: "acompanhar_pedido", descricao: "Mostra o pedido do cliente.", grava: false },
  ]) });
  guardados = [], recusaPdf = false;
  let r: any[] = [];
  const pedir = async (vezes: number, quem = CLIENTE) => {
    enviados = [], r = [], roteiro = [usa(...Array.from({ length: vezes }, () => ["sistema_acompanhar_pedido", {}] as [string, any])), (c: any) => (r = resultados(c), texto("Pronto!"))];
    await chega("me manda o pdf", quem);
  };
  await pedir(2);
  igual(guardados, [{ tipo: undefined, produto: "whatsapp", nome: "Pedido EC-25  ..x.pdf", texto: "%PDF-1.7 pedido" }]);
  igual(enviados.map((e) => e.type), ["document", "text"]); // antes do texto, e uma vez só
  igual(enviados[0].document, { id: "ARQ1", filename: "Pedido EC-25  ..x.pdf" });
  assert(r.every((x) => x.arquivos === undefined && x.arquivos_enviados.length === 1 && x.pedido === "EC-25"));
  igual(db.linhas("mensagens").filter((m) => m.tipo === "document").map((m) => [m.direcao, m.conteudo.document.id]), [["saida", "ARQ1"]]);
  await pedir(1, CHEFE); // a equipe também recebe
  igual([enviados[0].type, enviados[0].to], ["document", CHEFE]);

  const falhou = () => igual([enviados.map((e) => e.type), r[0].arquivos_nao_enviados.length, r[0].arquivos_enviados, r[0].pdf_do_pedido], [["text"], 1, undefined, url]);
  recusaPdf = true, await pedir(1), falhou();
  recusaPdf = false;
  for (const ruim of ["https://outro.teste.com.br/pdf/abc", "http://sistema.teste.com.br/pdf/abc", "https://sistema.teste.com.br.mal.com/pdf/abc"]) arquivos = [{ url: ruim, nome: "x" }], await pedir(1), falhou();
  arquivos = [{ url, nome: "x" }];
  pdf = async () => new Response("<html>login</html>"), await pedir(1), falhou();
  pdf = async () => new Response("%PDF-1.7 pedido");

  // Teste no painel: nada sai
  enviados = [], guardados = [], roteiro = [usa(["sistema_acompanhar_pedido", {}]), (c: any) => (r = resultados(c), texto("Pronto!"))];
  await tratarAcao(db as any, "u", "dono", { empresa_id: "emp", acao: "simular", mensagens: [{ de: "cliente", texto: "pdf" }] });
  igual([enviados.length, guardados.length, r[0].arquivos_nao_enviados.length], [0, 0, 1]);
} });

Deno.test({ name: "comercial: monta o pedido e passa para a equipe", ...opcoes, fn: async () => {
  await escritorio("geral");
  Object.assign(db.linhas("empresas")[0], { nome: "Ever Clean" });
  roteiro = [
    usa(["anotar_cliente", { nome: "João", empresa: "Clínica Vida", cnpj: "12.345.678/0001-90", pedido: "10 cx papel toalha; 5 gl detergente" }]),
    usa(["chamar_equipe", { resumo: "Clínica Vida quer 10 cx papel toalha e 5 gl detergente.", motivo: "Orçamento pronto", urgente: false, humor: "tranquilo" }]),
    texto("Passei seu pedido para a equipe."),
  ];
  await chega("quero 10 caixas de papel toalha e 5 galões de detergente", CLIENTE);
  const l = db.linhas("leads")[0];
  igual([l.etapa, l.dados.empresa, l.dados.cnpj, l.dados.pedido], ["atendimento", "Clínica Vida", "12345678000190", "10 cx papel toalha; 5 gl detergente"]);
  assert(pedidos[0].system[0].text.includes("Ever Clean") && !/imóve|advogad/i.test(pedidos[0].system[0].text));
} });

Deno.test({ name: "pessoas e horários: só o dono muda, e o número da assistente não entra", ...opcoes, fn: async () => {
  await escritorio();
  db.linhas("canais_whatsapp")[0].numero_exibicao = "+55 67 98103-7629";
  const acao = (papel: string, corpo: any) => tratarAcao(db as any, "u", papel, { empresa_id: "emp", ...corpo });
  igual((await acao("admin", { acao: "pessoa_salvar", telefone: "67 99999-1111", nome: "X", funcao: "negocio" })).status, 403);
  igual((await acao("atendente", { acao: "pessoas" })).status, 403);
  igual((await acao("dono", { acao: "pessoa_salvar", telefone: "(67) 98103-7629", nome: "X", funcao: "negocio" })).dados.erro, "proprio");
  igual((await acao("dono", { acao: "pessoa_salvar", telefone: "999", nome: "X", funcao: "negocio" })).status, 400);
  igual((await acao("dono", { acao: "pessoa_salvar", telefone: "+55 (67) 99999-1111", nome: "Lia", funcao: "pessoal" })).status, 200);
  assert(db.linhas("assistente_pessoas").some((p) => p.fone === "6799991111" && p.funcao === "pessoal"));
  igual((await acao("dono", { acao: "pessoa_apagar", fone: "6799991111" })).status, 200);
  igual(db.linhas("assistente_pessoas").length, 2);
  db.linhas("crm_config").push({ empresa_id: "emp", dados: { calendarSettings: { blocked: [{ from: "2027-01-01", to: "2027-01-02" }] }, outra: 1 } });
  igual((await acao("dono", { acao: "horarios_salvar", horarios: ["14:00", "08:30", "25:00"], duracao: 45, fim_de_semana: false })).status, 200);
  const d = db.linhas("crm_config")[0].dados;
  igual([d.calendarSettings.hours, d.calendarSettings.duration, d.calendarSettings.blocked.length, d.outra], [["08:30", "14:00"], 45, 1, 1]);
} });

Deno.test("conector: endereço e ferramentas", () => {
  for (const ruim of ["http://a.com", "https://localhost", "https://127.0.0.1", "https://[::1]/", "https://a.internal", "https://a.com:8080", "https://u:p@a.com", "x"]) igual(enderecoPublico(ruim), null);
  igual(enderecoPublico(" https://evercleancatalogo.netlify.app/.netlify/functions/atende "), "https://evercleancatalogo.netlify.app/.netlify/functions/atende");
  igual(lerFerramentas("x"), []);
  igual(lerFerramentas([{ nome: "ver_pedido", descricao: "Mostra o pedido do cliente." }])[0].grava, true); // na dúvida, conta como gravação
});

Deno.test({ name: "lista de marcar: formulário, risca vários, devolve o que falta; sem formulário, toca um por vez", ...opcoes, fn: async () => {
  await escritorio("imobiliario");
  Object.assign(db.linhas("canais_whatsapp")[0], { waba_id: "W1" });
  for (const [k, item] of ["Sabão em pó", "Amaciante", "Resistência para o chuveiro elétrico 220 volts", "Fio paralelo"].entries()) db.linhas("pessoal_listas").push({ id: `li${k}`, empresa_id: "emp", fone: "6791249793", lista: "Compras", item, feito_em: null, criado_em: `2026-01-0${k + 1}` });
  db.linhas("pessoal_listas").push({ id: "alheio", empresa_id: "emp", fone: "6700000000", lista: "Compras", item: "De outra pessoa", feito_em: null, criado_em: "2026-01-01" });
  const pedir = () => (roteiro = [usa(["enviar_lista_de_marcar", { lista: "compras" }]), texto("Mandei para você marcar.")], chega("traz a lista em enquete", OUTRA));
  await pedir();
  const f = enviados[0].interactive;
  igual([f.type, f.action.parameters.flow_id, f.action.parameters.flow_action_payload.data.itens.length], ["flow", "F1", 4]);
  assert(f.action.parameters.flow_action_payload.data.itens.every((i: any) => i.title.length <= 30) && f.action.parameters.flow_action_payload.data.itens[2].description.includes("220"));
  igual(db.linhas("canais_whatsapp")[0].fluxo_lista, { id: "F1" });

  const responder = (ids: string[], token = f.action.parameters.flow_token) =>
    chega({ type: "interactive", interactive: { type: "nfm_reply", nfm_reply: { name: "flow", body: "Sent", response_json: JSON.stringify({ flow_token: token, marcados: ids }) } } }, OUTRA);
  enviados = [], pedidos = [];
  await responder(["li0", "li2", "alheio"]);
  igual(pedidos.length, 0); // sem IA
  igual(db.linhas("pessoal_listas").map((i) => !!i.feito_em), [true, false, true, false, false]);
  assert(enviados.length === 1 && enviados[0].interactive.body.text.includes("Faltam 2") && !enviados[0].interactive.body.text.includes("outra pessoa"));
  assert(db.linhas("mensagens").some((m) => m.texto === "☑️ Sabão em pó, Resistência para o chuveiro elétrico 220 volts"));
  enviados = [];
  await responder(["li1", "li3"]);
  assert(enviados[0].text.body.includes("está completa"));

  // A Meta recusou o formulário: lista de tocar, e não insiste a cada pedido
  for (const i of db.linhas("pessoal_listas")) i.feito_em = null;
  db.linhas("canais_whatsapp")[0].fluxo_lista = null;
  let tentativas = 0;
  fluxosMeta = async () => (tentativas++, Response.json({ error: { message: "sem permissão", code: 10 } }, { status: 400 }));
  enviados = [];
  await pedir();
  igual(enviados[0].interactive.type, "list");
  await pedir();
  igual(tentativas, 1);
  enviados = [];
  await chega({ type: "interactive", interactive: { type: "list_reply", list_reply: { id: "riscar:li1", title: "Amaciante" } } }, OUTRA);
  assert(db.linhas("pessoal_listas")[1].feito_em && enviados[0].interactive.action.sections[0].rows.length === 3);

  // Empresa verificada depois: publica o rascunho que ficou e passa a usar as caixas de marcar
  db.linhas("canais_whatsapp")[0].fluxo_lista.em = "2026-01-01";
  fluxosMeta = async () => Response.json({ data: [{ id: "R1", name: "cotidiana_lista_de_marcar", status: "DRAFT", validation_errors: [] }] });
  enviados = [];
  await pedir();
  igual([enviados[0].interactive.type, enviados[0].interactive.action.parameters.flow_id], ["flow", "R1"]);

  // Quem não é da casa não risca nada
  roteiro = [texto("Oi!")];
  await chega({ type: "interactive", interactive: { type: "list_reply", list_reply: { id: "riscar:li0", title: "x" } } }, CLIENTE);
  assert(!db.linhas("pessoal_listas")[0].feito_em);
} });
