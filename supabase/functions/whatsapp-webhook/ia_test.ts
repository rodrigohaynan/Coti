// Atendente com IA de ponta a ponta: banco em memória, Meta, Claude e Groq simulados.
// deno-lint-ignore-file no-explicit-any
import { deepStrictEqual as igual, ok as assert } from "node:assert";
import { BancoFalso } from "../_shared/teste/banco_falso.ts";

Deno.env.set("WA_APP_SECRET", "segredo");
Deno.env.set("WA_GRAPH_BASE", "https://graph.teste");
Deno.env.set("WA_ATRASO_DIGITANDO", "0.01"); // 6 s viram 60 ms
const { tratarRequisicao } = await import("./handler.ts");
const { tratarAcao } = await import("../robo-ia/handler.ts");
const { arrumarTurnos, baloes, emReais, horariosLivres, instrucoes } = await import("../_shared/agente.ts");
const { semPrecoAntigo } = await import("../_shared/imoveis.ts");
const { cifrar, enderecoValido } = await import("../_shared/avisos.ts");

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
async function chega(msg: any) {
  const corpo = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ changes: [{ field: "messages", value: {
      metadata: { phone_number_id: "PNID" },
      contacts: [{ profile: { name: "Ana Souza" }, wa_id: "5567988887777" }],
      messages: [{ from: "5567988887777", id: `in.${++seq}`, timestamp: (Date.now() / 1000).toFixed(3), ...(typeof msg === "string" ? { type: "text", text: { body: msg } } : msg) }],
    } }] }],
  });
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode("segredo"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const s = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(corpo)));
  const ass = "sha256=" + Array.from(s).map((b) => b.toString(16).padStart(2, "0")).join("");
  await tratarRequisicao(new Request("https://f/", { method: "POST", body: corpo, headers: { "x-hub-signature-256": ass } }), db as any);
}
const pausa = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const conversa = () => db.linhas("conversas")[0];
const textos = () => enviados.map((e) => e.text?.body ?? e.image?.caption ?? e.interactive?.body.text ?? "");
const ultimoTurno = (p: any) => p.messages.at(-1);
const opcoes = { sanitizeOps: false, sanitizeResources: false };

Deno.test({ name: "pergunta livre recebe resposta livre, sem menu", ...opcoes, fn: async () => {
  await preparar();
  roteiro = [texto("Oi, Ana! Sou a LIA, assistente virtual do Rodrigo. **Funciona assim**: simulação e análise de crédito.\n\nJá tem um imóvel em vista?")];
  await chega("Como faço pra financiar esse imóvel?");
  igual(textos().length, 2);
  assert(textos()[0].includes("*Funciona assim*") && !textos()[0].includes("**"));
  assert(enviados.every((e) => e.type === "text"));
  igual(pedidos[0].model, "claude-haiku-5-5");
  assert(!("temperature" in pedidos[0]));
  igual(conversa().fluxo_estado.ia, true);
  igual(conversa().robo_ocupado_ate, null);
  igual(db.linhas("robo_uso")[0].respostas, 1);
} });

Deno.test({ name: "mensagens seguidas viram uma resposta só", ...opcoes, fn: async () => {
  await preparar();
  roteiro = [texto("Oi! Temos sim.")];
  const a = chega("oi");
  await pausa(15);
  const b = chega("tem casa no Tiradentes?");
  await Promise.all([a, b]);
  igual(pedidos.length, 1);
  igual(ultimoTurno(pedidos[0]).content.map((c: any) => c.text), ["oi", "tem casa no Tiradentes?"]);
  igual(enviados.length, 1);
} });

Deno.test({ name: "mensagem que chega enquanto pensa: descarta e responde tudo junto", ...opcoes, fn: async () => {
  await preparar();
  demora = 120;
  roteiro = [texto("resposta velha"), texto("resposta completa")];
  const a = chega("oi");
  await pausa(110);
  const b = chega("e seguro?");
  await Promise.all([a, b]);
  igual(textos(), ["resposta completa"]);
} });

Deno.test({ name: "consulta o catálogo, envia fotos e anota na ficha", ...opcoes, fn: async () => {
  await preparar();
  let lido: any;
  roteiro = [
    usa(["buscar_imoveis", { finalidade: "venda", tipo: "Casa", valor_max: 500000 }], ["atualizar_ficha", { objetivo: "Comprar", tipo: "Casa", valor: 500000 }]),
    (c: any) => {
      lido = ultimoTurno(c).content.map((x: any) => JSON.parse(x.content));
      igual(c.messages.at(-2).content[0], { type: "thinking", thinking: "", signature: "abc" });
      return usa(["enviar_imovel", { codigo: "12" }]);
    },
    texto("Essa tem 3 quartos. Quer conhecer?"),
  ];
  await chega("procuro casa até 500 mil");
  igual(lido[0].imoveis.map((i: any) => i.codigo), ["12"]); // o inativo não aparece
  igual([lido[0].imoveis[0].pagina, lido[0].imoveis[0].link], [undefined, undefined]); // sem site e sem vazar a origem
  igual(enviados.map((e) => e.type), ["image", "image", "text"]);
  const [f] = db.linhas("crm_clientes");
  igual([f.nome, f.telefone, f.etapa], ["Ana Souza", "(67) 98888-7777", "Imóveis apresentados"]);
  igual([f.dados.intent, f.dados.budget, f.dados.memory.type, f.dados.memory.propertyId], ["Comprar", 500000, "Casa", "im12"]);
  igual(db.linhas("leads")[0].dados.interesse, "Comprar");
} });

Deno.test({ name: "agenda visita livre, recusa ocupada e troca de horário sem duplicar", ...opcoes, fn: async () => {
  await preparar();
  db.linhas("crm_visitas").push({ id: "v0", empresa_id: "emp", cliente_id: "outro", data: dia(2), hora: "09:00:00", duracao: 60, status: "Confirmada" });
  let r1: any;
  roteiro = [
    usa(["agendar_visita", { data: dia(2), hora: "09:00", codigo: "12" }]),
    (c: any) => (r1 = JSON.parse(ultimoTurno(c).content[0].content), usa(["agendar_visita", { data: dia(2), hora: "14:00", codigo: "12" }])),
    texto("Reservei às 14h."),
    usa(["agendar_visita", { data: dia(3), hora: "10:30" }]),
    texto("Mudei."),
  ];
  await chega("quero visitar a 12");
  igual(r1.livres_neste_dia, ["10:30", "14:00", "15:30"]);
  let minhas = db.linhas("crm_visitas").filter((v) => v.id !== "v0");
  igual(minhas.map((v) => [v.data, v.hora, v.status, v.imovel_id]), [[dia(2), "14:00", "A confirmar", "im12"]]);
  igual(avisos.length, 1);
  await chega("melhor no outro dia às 10:30");
  minhas = db.linhas("crm_visitas").filter((v) => v.id !== "v0");
  igual(minhas.map((v) => [v.data, v.hora, v.imovel_id]), [[dia(3), "10:30", "im12"]]);
} });

Deno.test({ name: "cliente irritado: pede desculpa, passa para o corretor e avisa o celular", ...opcoes, fn: async () => {
  await preparar();
  db.linhas("avisos_aparelhos").push({ ...db.linhas("avisos_aparelhos")[0], endpoint: "https://fcm.googleapis.com/fcm/send/morto" });
  roteiro = [usa(["chamar_corretor", { resumo: "Esperou retorno e ninguém ligou.", motivo: "Reclamação", humor: "irritado" }]), texto("Sinto muito, Ana. Já chamei o Rodrigo.")];
  await chega("ninguém me retorna, que absurdo");
  igual(conversa().status, "aguardando");
  igual(db.linhas("crm_clientes")[0].dados.summary.mood, "irritado");
  igual(avisos.length, 2);
  assert(avisos[0].headers.Authorization.startsWith("vapid t="));
  igual(db.linhas("avisos_aparelhos").length, 1); // aparelho que saiu é esquecido
  // Corretor com a conversa: robô calado, só o aviso
  await chega("alô?");
  igual([enviados.length, pedidos.length, avisos.length], [1, 2, 3]);
} });

Deno.test({ name: "áudio vira texto; foto e PDF são lidos", ...opcoes, fn: async () => {
  await preparar();
  roteiro = [texto("Claro!"), texto("Vi a foto."), texto("Li o documento.")];
  await chega({ type: "audio", audio: { id: "midia-audio" } });
  igual(ultimoTurno(pedidos[0]).content[0].text, "🎤 quero marcar uma visita");
  await chega({ type: "image", image: { id: "midia-foto", caption: "é essa" } });
  igual(ultimoTurno(pedidos[1]).content.map((c: any) => c.type), ["image", "text"]);
  await chega({ type: "document", document: { id: "midia-pdf" } });
  igual(ultimoTurno(pedidos[2]).content[0].type, "document");
  assert(JSON.stringify(pedidos[2].messages).includes("mandou uma foto antes"));
  // Sem a chave de áudio, pede para escrever
  Deno.env.delete("GROQ_API_KEY");
  roteiro = [texto("Pode escrever?")];
  await chega({ type: "audio", audio: { id: "midia-audio" } });
  assert(ultimoTurno(pedidos[3]).content[0].text.includes("peça"));
} });

Deno.test({ name: "falha da IA: roteiro fixo no começo, corretor no meio", ...opcoes, fn: async () => {
  await preparar();
  const negada = () => Response.json({ error: { message: "invalid x-api-key" } }, { status: 401 });
  roteiro = [negada, texto("Oi!"), negada];
  await chega("oi");
  igual(enviados.at(-1).type, "interactive"); // roteiro fixo assumiu
  await chega("quero financiar");
  igual(textos().at(-1), "Oi!");
  await chega("e aí?");
  igual(conversa().status, "aguardando");
  igual(avisos.length, 1);
  igual(conversa().robo_ocupado_ate, null);
} });

Deno.test({ name: "token da Meta recusado: avisa o corretor e mostra no CRM", ...opcoes, fn: async () => {
  await preparar();
  tokenVencido = true;
  roteiro = [texto("Oi!\n\nTudo bem?"), texto("Oi, Ana!")];
  await chega("oi");
  const falhas = db.linhas("mensagens").filter((m) => m.status === "falhou");
  igual([falhas.length, avisos.length, conversa().status], [2, 1, "bot"]);
  assert(falhas[0].erro.includes("Troque o token") && falhas[0].erro.includes("190"));
  const s = () => tratarAcao(db as any, "u", "dono", { empresa_id: "emp", acao: "situacao" });
  igual((await s()).dados.numero.ok, false);
  tokenVencido = false;
  igual((await s()).dados.numero.ok, true);
  await chega("oi?"); // o que não chegou não entra no histórico: responde de novo
  igual(pedidos[1].messages.length, 1);
  igual(textos(), ["Oi, Ana!"]);
} });

Deno.test("preço vale pelo cadastro", () => {
  igual(semPrecoAntigo("Casa\n💰 Valor: R$ 315.000\nValor do condomínio: R$ 300\nÓtima"), "Casa\nValor do condomínio: R$ 300\nÓtima");
});

Deno.test({ name: "sem chave, desligada ou no jurídico, segue o roteiro fixo", ...opcoes, fn: async () => {
  await preparar();
  Deno.env.delete("ANTHROPIC_API_KEY");
  await chega("oi");
  igual(enviados.at(-1).type, "interactive");
  await preparar();
  db.linhas("empresas")[0].config = { ia: { ativo: false } };
  await chega("oi");
  igual(enviados.at(-1).type, "interactive");
  await preparar(); // empresa de outra pessoa não gasta a chave
  db.tabelas.ia_empresas = [];
  await chega("oi");
  igual(enviados.at(-1).type, "interactive");
  const s = await tratarAcao(db as any, "u", "dono", { empresa_id: "emp", acao: "simular", mensagens: [{ de: "cliente", texto: "oi" }] });
  igual([s.status, pedidos.length], [403, 0]);
  await preparar("juridico");
  await chega("oi");
  assert(enviados.length && !pedidos.length);
} });

Deno.test({ name: "limite diário e corretor que assume no meio", ...opcoes, fn: async () => {
  await preparar();
  db.linhas("empresas")[0].config = { ia: { limite_diario: 1 } };
  roteiro = [texto("Oi!")];
  await chega("oi");
  await chega("tudo bem?");
  igual([pedidos.length, conversa().status], [1, "aguardando"]);
  await preparar();
  roteiro = [() => (conversa().status = "humano", texto("atrasada"))];
  await chega("oi");
  igual(enviados.length, 0);
  igual(conversa().status, "humano");
} });

Deno.test({ name: "CPF errado não é guardado; pedir para parar encerra", ...opcoes, fn: async () => {
  await preparar();
  let r: any;
  roteiro = [usa(["salvar_dados_simulacao", { fin_nome: "Ana", fin_cpf: "111.111.111-11" }]), (c: any) => (r = JSON.parse(ultimoTurno(c).content[0].content), texto("Confere o CPF?")),
    usa(["encerrar_contato", {}]), texto("Tudo bem, não mando mais nada.")];
  await chega("Ana, 111.111.111-11");
  assert(r.aviso);
  igual(db.linhas("leads")[0].dados, { fin_nome: "Ana" });
  await chega("não quero mais mensagens");
  igual(conversa().status, "encerrada");
  igual(db.linhas("crm_clientes")[0].dados.consent, "Não deseja");
} });

Deno.test({ name: "teste no CRM não grava nem envia", ...opcoes, fn: async () => {
  await preparar();
  roteiro = [usa(["atualizar_ficha", { nome: "X" }], ["agendar_visita", { data: dia(2), hora: "14:00" }], ["chamar_corretor", { resumo: "a", motivo: "b", humor: "tranquilo" }]), texto("Pronto")];
  const r = await tratarAcao(db as any, "u", "dono", { empresa_id: "emp", acao: "simular", mensagens: [{ de: "cliente", texto: "oi" }], ia: { nome: "Bia" } });
  igual([r.status, r.dados.textos, r.dados.transferir, r.dados.acoes.length], [200, ["Pronto"], true, 3]);
  assert(pedidos[0].system[0].text.includes("Você é Bia"));
  igual([db.linhas("crm_clientes").length, db.linhas("crm_visitas").length, enviados.length, avisos.length], [0, 0, 0, 0]);
  igual((await tratarAcao(db as any, "u", "atendente", { empresa_id: "emp", acao: "salvar", ia: {} })).status, 403);
  await tratarAcao(db as any, "u", "dono", { empresa_id: "emp", acao: "salvar", ia: { nome: "Bia", limite_diario: 99999 } });
  igual([db.linhas("empresas")[0].config.ia.nome, db.linhas("empresas")[0].config.ia.limite_diario], ["Bia", 2000]);
  roteiro = [() => Response.json({ error: { message: "Your credit balance is too low" } }, { status: 400 })];
  const s = await tratarAcao(db as any, "u", "dono", { empresa_id: "emp", acao: "simular", mensagens: [{ de: "cliente", texto: "oi" }] });
  assert(s.dados.mensagem.includes("sem crédito"));
} });

Deno.test({ name: "print de imóvel vira ficha, sem inventar campo", ...opcoes, fn: async () => {
  await preparar();
  const ler = (extra: any = {}) => tratarAcao(db as any, "u", "atendente", { empresa_id: "emp", acao: "ler_imovel", prints: [{ tipo: "image/jpeg", dados: "A".repeat(400) }], ...extra });
  roteiro = [usa(["registrar_imovel", { encontrou: true, titulo: "Casa com vidro fumê", tipo: "Casa", modalidade: "Comprar", preco: 259000, area_m2: 62, quartos: -1, endereco: "Rua A, 1", uf: "ms", detalhes: [{ campo: "Suítes", valor: "1" }, { campo: "Proprietário", valor: "Zé" }], caracteristicas: ["Quintal"], descricao: "✅ Quintal" }]),
    usa(["registrar_imovel", { encontrou: false }]), texto("não sei")];
  const r = await ler({ texto: "Guaicurus" });
  igual([r.status, r.dados.ficha], [200, { title: "Casa com vidro fumê", type: "Casa", intent: "Comprar", price: 259000, city: "", neighborhood: "", beds: 0, baths: 0, area: 62, uf: "MS", address: "Rua A, 1", details: { suites: 1, features: ["Quintal"] }, notes: "✅ Quintal" }]);
  igual(pedidos[0].messages[0].content.map((c: any) => c.type), ["image", "text"]);
  assert(pedidos[0].messages[0].content[1].text.includes("Guaicurus"));
  igual(db.linhas("robo_uso")[0].respostas, 1);
  igual((await ler()).status, 422);
  igual((await ler()).status, 502);
  igual((await ler({ prints: [] })).status, 400);
  igual((await ler({ prints: [{ tipo: "image/svg+xml", dados: "A".repeat(400) }] })).status, 400);
  db.tabelas.ia_empresas = [];
  igual((await ler()).status, 403);
} });

Deno.test({ name: "aviso cifrado abre no aparelho; endereço estranho é recusado", ...opcoes, fn: async () => {
  const { par, p256dh, auth } = await preparar();
  const corpo = await cifrar('{"titulo":"Olá"}', { endpoint: "", p256dh, auth });
  // Decifra do jeito que o navegador faz (RFC 8291)
  const de = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const enc = (s: string) => new TextEncoder().encode(s);
  const salt = corpo.slice(0, 16), origem = corpo.slice(21, 21 + corpo[20]), dados = corpo.slice(21 + corpo[20]);
  const pub = await crypto.subtle.importKey("raw", origem, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const seg = await crypto.subtle.deriveBits({ name: "ECDH", public: pub }, par.privateKey, 256);
  const hk = async (m: any, s: any, i: any, t: number) => crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: s, info: i }, await crypto.subtle.importKey("raw", m, "HKDF", false, ["deriveBits"]), t * 8);
  const ikm = await hk(seg, de(auth), new Uint8Array([...enc("WebPush: info\0"), ...de(p256dh), ...origem]), 32);
  const chave = await crypto.subtle.importKey("raw", await hk(ikm, salt, enc("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["decrypt"]);
  const claro = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: await hk(ikm, salt, enc("Content-Encoding: nonce\0"), 12) }, chave, dados));
  igual(new TextDecoder().decode(claro), '{"titulo":"Olá"}\x02');
  for (const u of ["http://fcm.googleapis.com/x", "https://evil.com/x", "https://fcm.googleapis.com.evil.com/x", "https://127.0.0.1/"]) assert(!enderecoValido(u));
} });

Deno.test("partes puras: turnos, balões, agenda e instruções", () => {
  const t = (role: any, text: string) => ({ role, content: [{ type: "text", text }] });
  igual(arrumarTurnos([t("assistant", "a"), t("user", "b"), t("user", "c"), t("assistant", "d")]).map((x) => [x.role, x.content.length]), [["user", 2]]);
  igual(baloes("a\n\nb\n\nc\n\nd"), ["a", "b", "c\nd"]);
  const ag = { zone: "America/Campo_Grande", hours: ["09:00", "10:30"], weekend: false, duration: 60 };
  igual(horariosLivres(ag, [], "2026-12-19", { dia: "2026-12-17", hora: "08:00" }), []); // sábado
  igual(horariosLivres(ag, [{ data: "2026-12-18", hora: "10:00" }], "2026-12-18", { dia: "2026-12-17", hora: "08:00" }), ["09:00"]);
  igual(horariosLivres(ag, [], "2026-12-17", { dia: "2026-12-17", hora: "09:30" }), ["10:30"]);
  const bloq = { ...ag, blocked: [{ from: "2026-12-21", to: "2026-12-23", note: "Viagem" }, { from: "2026-12-28", to: "2026-12-28" }] };
  igual(["2026-12-21", "2026-12-23", "2026-12-24", "2026-12-28"].map((d) => horariosLivres(bloq, [], d, { dia: "2026-12-17", hora: "08:00" }).length), [0, 0, 2, 0]);
  assert(instrucoes({ id: "e", nome: "x" }).includes("assistente virtual de Rodrigo Amaral"));
});

Deno.test({ name: "ficha guarda dados sem campo próprio, sem repetir nem aceitar o que é proibido", ...opcoes, fn: async () => {
  await preparar();
  roteiro = [
    usa(["atualizar_ficha", { email: "ana@x.com", outros: [{ campo: "estado civil", valor: "Casada" }, { campo: "Pets", valor: "2 cães" }, { campo: "Senha do banco", valor: "123" }, { campo: "Visita agendada", valor: "sábado" }, { campo: "Imóvel de interesse", valor: "112" }] }],
      ["salvar_dados_simulacao", { fin_renda: "11000", fin_entrada: "R$ 40 mil", fin_cpf: "529.982.247-25" }]),
    texto("Anotei!"),
    usa(["atualizar_ficha", { outros: [{ campo: "Estado Civil", valor: "Divorciada" }] }]),
    (c: any) => {
      const s = c.system[1].text;
      assert(s.includes("Pets") && s.includes("11000") && s.includes("já informado") && !s.includes("52998224725"));
      return texto("Certo.");
    },
  ];
  await chega("sou casada, tenho 2 cães, ganho 11 mil e tenho 40 mil");
  await chega("na verdade divorciada");
  const { dados } = db.linhas("crm_clientes")[0];
  igual([dados.email, dados.extra, dados.memory.entry], ["ana@x.com", { "Estado civil": "Divorciada", Pets: "2 cães" }, 40000]);
} });

Deno.test({ name: "ler a conversa completa só o que falta na ficha", ...opcoes, fn: async () => {
  await preparar();
  roteiro = [usa(["atualizar_ficha", { cidade: "Campo Grande", valor: 300000 }]), texto("Legal!")];
  await chega("procuro até 300 mil em Campo Grande");
  conversa().status = "humano";
  await chega("somos eu, meu marido e 2 filhos. tenho FGTS");
  roteiro = [usa(["atualizar_ficha", { cidade: "Dourados", valor: 1, outros: [{ campo: "Filhos", valor: "2" }] }], ["salvar_dados_simulacao", { fin_fgts: "Sim" }], ["chamar_corretor", { resumo: "x" }])];
  const n = enviados.length;
  const r = await tratarAcao(db as any, "u", "atendente", { empresa_id: "emp", acao: "completar_ficha", conversa_id: conversa().id });
  igual([r.status, r.dados.novos, enviados.length], [200, 2, n]); // não manda nada ao cliente
  const { dados } = db.linhas("crm_clientes")[0];
  igual([dados.city, dados.budget, dados.extra], ["Campo Grande", 300000, { Filhos: "2" }]);
  igual(db.linhas("leads").at(-1)!.dados.fin_fgts, "Sim");
  const pedido = pedidos.at(-1).messages[0].content;
  assert(pedido.includes("CLIENTE: somos eu") && pedido.includes("ASSISTENTE: Legal!"));
  igual(pedidos.at(-1).tools.map((t: any) => t.name), ["atualizar_ficha", "salvar_dados_simulacao"]);
} });

Deno.test("valores em reais escritos de vários jeitos", () => {
  igual(["40 mil", "R$ 40.000,00", "40000", "1,5 milhão", "40k", "não tenho", "11000.50"].map(emReais), [40000, 40000, 40000, 1500000, 40000, 0, 11001]);
});

Deno.test({ name: "só fala de anúncio com quem veio de um", ...opcoes, fn: async () => {
  await preparar();
  db.linhas("trafego_anuncios").push({ id: "a", empresa_id: "emp", imovel_id: "iz", auditoria: { situacao: "No ar" }, criado_em: "2026-01-01" });
  db.linhas("imoveis").push({ id: "iz", empresa_id: "emp", codigo: "990", tipo: "Casa", bairro: "Jardim Nashville", ativo: true });
  const visto = () => pedidos.at(-1).system[1].text;
  roteiro = [texto("Oi! Em que posso ajudar?")];
  await chega("Ola");
  assert(visto().includes("Não há registro de como ele chegou") && !visto().includes("anúncio pago"));
  roteiro = [texto("Oi!")];
  await chega({ type: "text", text: { body: "Quero saber mais" }, referral: { headline: "Casa pronta", source_type: "ad" } });
  assert(visto().includes("por este anúncio") && visto().includes("Casa pronta") && visto().includes("990"));
} });
