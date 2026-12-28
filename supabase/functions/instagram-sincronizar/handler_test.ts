// Instagram Direct de ponta a ponta, com a API do Instagram e o Claude simulados.
// deno-lint-ignore-file no-explicit-any
import { deepStrictEqual as igual, ok as assert } from "node:assert";
import { BancoFalso } from "../_shared/teste/banco_falso.ts";

Deno.env.set("WA_ATRASO_DIGITANDO", "0.01");
const { sincronizarTudo } = await import("./handler.ts");
const { tratarAcao } = await import("../robo-ia/handler.ts");
const { arquivoDaMeta, lerMensagem, partes } = await import("../_shared/instagram.ts");

const EU = { id: "999", username: "rodrigoamaral.imoveis" };
const ANA = { id: "555", username: "ana.s" };
let db: BancoFalso, enviados: any[], pedidos: any[], roteiro: any[], conversas: Record<string, any[]>, modo: any;
const opcoes = { sanitizeOps: false, sanitizeResources: false };
const TOKEN = "IG" + "a".repeat(80);
let n = 0;
const msg = (de: any, texto: string, ha = 0, extra = {}) => ({
  id: `m${++n}`,
  created_time: new Date(Date.now() - ha * 1000).toISOString().replace("Z", "+0000"),
  from: de,
  to: { data: [de === EU ? ANA : EU] },
  message: texto,
  ...extra,
});
const diz = (t: string) => ({ stop_reason: "end_turn", content: [{ type: "text", text: t }], usage: {} });
const usa = (name: string, input: any) => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "t", name, input }], usage: {} });

function preparar() {
  Deno.env.set("ANTHROPIC_API_KEY", "x");
  db = new BancoFalso();
  enviados = [], pedidos = [], roteiro = [], conversas = {}, modo = {};
  db.linhas("empresas").push({ id: "emp", nome: "Rodrigo", segmento: "imobiliario", config: { ia: { instagram: true } } });
  db.linhas("ia_empresas").push({ empresa_id: "emp" });
  globalThis.fetch = (async (u: any, init: any) => {
    const url = new URL(String(u));
    const erro = (code: number, message: string) => Response.json({ error: { code, message } }, { status: 400 });
    if (url.hostname === "api.anthropic.com") {
      pedidos.push(JSON.parse(init.body));
      const r = roteiro.shift();
      return Response.json(typeof r === "function" ? r(pedidos.at(-1)) : r);
    }
    if (url.hostname.endsWith("cdninstagram.com")) return new Response(new Uint8Array([1]), { headers: { "content-type": "image/jpeg" } });
    const unificado = new Headers(init?.headers).get("authorization")?.startsWith("Bearer EAA") ?? false;
    if (url.hostname !== (unificado ? "graph.facebook.com" : "graph.instagram.com")) throw new Error("endereço inesperado " + url);
    if (modo.vencido) return erro(190, "Session expired");
    const p = url.pathname.replace(/^\/v[\d.]+\//, "");
    if (url.pathname === "/refresh_access_token") return Response.json({ access_token: "IGnovo" });
    if (p === "me/assigned_instagram_accounts") return Response.json({ data: modo.contas ?? [{ id: "999", username: EU.username }] });
    if (p === "me") return Response.json({ id: "app1", user_id: "999", username: EU.username, name: "Rodrigo Amaral" });
    if (p === "999/conversations") {
      if (modo.semMensagens) return erro(10, "no permission");
      return Response.json({ data: Object.keys(conversas).map((id) => ({ id, updated_time: conversas[id].at(-1)?.created_time })) });
    }
    if (p === "999/subscribed_apps") {
      modo.assinou = (modo.assinou ?? 0) + 1;
      return modo.semAssinar ? erro(100, "no callback") : Response.json({ success: true });
    }
    if (p.endsWith("/messages") && init.method === "POST") {
      const c = JSON.parse(init.body);
      if (modo.foraDaJanela) return erro(10, "(#10) outside of allowed window");
      // A Meta exige "attachment" no singular para uma foto
      if (c.message.attachments || (c.message.attachment && modo.semFoto)) return erro(100, "(#100) Field message[attachments][0] must be a valid json object");
      enviados.push(c);
      const id = `out${++n}`;
      conversas.c1?.push(msg(EU, c.message.text ?? "", 0, { id }));
      return Response.json({ message_id: id });
    }
    if (p === modo.quebrada) return erro(2, "temporário");
    if (conversas[p]) {
      if (modo.simples && url.searchParams.get("fields") !== "messages") return erro(100, "unsupported");
      const d = [...conversas[p]].reverse();
      return Response.json({ messages: { data: modo.simples ? d.map(({ id, created_time }) => ({ id, created_time })) : d } });
    }
    const uma = Object.values(conversas).flat().find((m) => m.id === p);
    if (uma) return Response.json(uma);
    if (p === "555" && url.searchParams.get("fields") === "profile_pic") {
      modo.pediuFoto = (modo.pediuFoto ?? 0) + 1;
      return modo.fotoFalha ? erro(2, "temporário") : Response.json(modo.semPerfil ? {} : { profile_pic: "https://x.cdninstagram.com/p.jpg" });
    }
    if (p === "555") return Response.json({ name: "Ana Souza", username: "ana.s" });
    return erro(100, "?");
  }) as any;
}
const acao = (a: any, papel = "dono") => tratarAcao(db as any, "u", papel, { empresa_id: "emp", ...a });
async function conectar(ha = 600, token = TOKEN) {
  igual((await acao({ acao: "instagram_conectar", token })).dados, { usuario: EU.username });
  const c = db.linhas("canais_whatsapp")[0];
  c.conectado_em = c.sincronizado_em = new Date(Date.now() - ha * 1000).toISOString();
}
const conversa = () => db.linhas("conversas")[0];
const ler = () => sincronizarTudo(db as any);

Deno.test({ name: "cliente novo no Direct: robô responde uma vez só, sem negrito", ...opcoes, fn: async () => {
  preparar();
  await conectar();
  conversas.c1 = [msg(ANA, "oi", 5), msg(ANA, "quanto é a casa?", 2)];
  roteiro = [usa("atualizar_ficha", { telefone: "67 98888-7777" }), diz("Oi, Ana! A *casa* custa R$ 270.000.")];
  await ler();
  igual(enviados, [{ recipient: { id: "555" }, message: { text: "Oi, Ana! A casa custa R$ 270.000." } }]);
  assert(pedidos[0].system[0].text.includes("Direct do Instagram"));
  igual(pedidos[0].messages[0].content.length, 2);
  const [f] = db.linhas("crm_clientes");
  igual([f.nome, f.telefone, f.dados.channel], ["Ana Souza", "(67) 98888-7777", "instagram"]);
  igual(db.linhas("contatos")[0].dados.instagram, "ana.s");
  // Próximas leituras: nada repetido, e a resposta do robô não é confundida com a do corretor
  conversas.c1.at(-1).created_time = new Date(Date.now() - 60000).toISOString();
  await ler();
  await ler();
  igual([enviados.length, db.linhas("mensagens").length, conversa().status], [1, 3, "bot"]);
} });

Deno.test({ name: "quem já conversava antes fica com o corretor", ...opcoes, fn: async () => {
  preparar();
  await conectar(60);
  conversas.c1 = [msg(ANA, "e o churrasco?", 5000), msg(ANA, "bora sábado", 5)];
  await ler();
  igual([conversa().status, enviados.length, db.linhas("mensagens").length], ["aguardando", 0, 1]);
} });

Deno.test({ name: "robô desligado no Instagram: só entra no CRM", ...opcoes, fn: async () => {
  preparar();
  await conectar();
  db.linhas("empresas")[0].config = {};
  conversas.c1 = [msg(ANA, "oi", 3)];
  await ler();
  igual([conversa().status, enviados.length], ["aguardando", 0]);
} });

Deno.test({ name: "resposta pelo aplicativo tira o robô; foto é lida; forma mínima funciona", ...opcoes, fn: async () => {
  preparar();
  await conectar();
  conversas.c1 = [msg(ANA, "", 3, { attachments: { data: [{ image_data: { url: "https://x.cdninstagram.com/a.jpg" } }] } })];
  roteiro = [diz("Que bonita!")];
  await ler();
  igual(pedidos[0].messages[0].content[0].type, "image");
  conversas.c1.push(msg(EU, "Oi Ana, aqui é o Rodrigo", 50));
  modo.simples = true;
  await ler();
  igual(conversa().status, "humano");
  assert(db.linhas("mensagens").some((m) => m.autor === "atendente" && m.texto.includes("aqui é o Rodrigo")));
  conversas.c1.push(msg(ANA, "obrigada", 1));
  await ler();
  igual([enviados.length, conversa().ultima_mensagem], [1, "obrigada"]);
} });

Deno.test({ name: "token: recusa, vencimento, renovação e desconexão", ...opcoes, fn: async () => {
  preparar();
  igual((await acao({ acao: "instagram_conectar", token: "curto" })).status, 400);
  igual((await acao({ acao: "instagram_conectar", token: TOKEN }, "atendente")).status, 403);
  modo.semMensagens = true;
  const r = await acao({ acao: "instagram_conectar", token: TOKEN });
  assert(r.status === 400 && r.dados.mensagem.includes("Permitir acesso"));
  igual(db.linhas("canais_whatsapp").length, 0);
  modo = {};
  await conectar();
  db.linhas("canais_segredos")[0].atualizado_em = "2026-01-01T00:00:00Z";
  await ler();
  igual(db.linhas("canais_segredos")[0].access_token, "IGnovo");
  modo.vencido = true;
  await ler();
  assert(db.linhas("canais_whatsapp")[0].erro.includes("Troque o token"));
  modo = {};
  await conectar();
  igual([db.linhas("canais_whatsapp").length, db.linhas("canais_whatsapp")[0].erro], [1, null]);
  await acao({ acao: "instagram_desconectar" });
  igual([db.linhas("canais_whatsapp")[0].ativo, db.linhas("canais_segredos").length], [false, 0]);
} });

Deno.test({ name: "login unificado: lê, responde e não tenta renovar", ...opcoes, fn: async () => {
  preparar();
  const token = "EAA" + "b".repeat(80);
  modo.contas = [];
  assert((await acao({ acao: "instagram_conectar", token })).dados.mensagem.includes("nenhum Instagram"));
  modo.contas = [{ id: "1", username: "cotidianasolucoes" }, { id: "999", username: EU.username }];
  igual((await acao({ acao: "instagram_conectar", token })).dados, { escolher: ["cotidianasolucoes", EU.username] });
  igual((await acao({ acao: "instagram_conectar", token, usuario: EU.username })).dados, { usuario: EU.username });
  igual((await acao({ acao: "instagram_conectar", token, usuario: "outro" })).status, 400);
  modo.contas = undefined;
  await conectar(600, token);
  db.linhas("canais_segredos")[0].atualizado_em = "2026-01-01T00:00:00Z";
  conversas.c1 = [msg(ANA, "oi", 3)];
  roteiro = [diz("Oi, Ana!")];
  await ler();
  igual(enviados.map((e) => e.message.text), ["Oi, Ana!"]);
  igual(db.linhas("canais_segredos")[0].access_token, token);
} });

Deno.test({ name: "Meta recusa a resposta: passa para o corretor; devolver ao robô tenta de novo", ...opcoes, fn: async () => {
  preparar();
  await conectar();
  conversas.c1 = [msg(ANA, "Bom dia", 5)];
  modo.foraDaJanela = true;
  roteiro = [diz("Bom dia!"), diz("Bom dia, Ana!")];
  await ler();
  igual([conversa().status, enviados.length], ["aguardando", 0]);
  const f = db.linhas("mensagens").find((m) => m.status === "falhou")!;
  assert(f.erro.includes("aplicativo do Instagram") && f.erro.includes("#10"));
  modo.foraDaJanela = false;
  igual((await acao({ acao: "retomar", conversa_id: conversa().id })).dados, { respondendo: true });
  igual(enviados.map((e) => e.message.text), ["Bom dia, Ana!"]);
  igual(conversa().status, "bot");
  // Já respondida: só devolve, sem repetir
  igual((await acao({ acao: "retomar", conversa_id: conversa().id })).dados, { respondendo: false });
  igual((await acao({ acao: "retomar", conversa_id: "outra" })).status, 404);
  igual(enviados.length, 1);
} });

Deno.test({ name: "áudio do Direct, que a Meta não entrega: o robô é orientado a pedir texto", ...opcoes, fn: async () => {
  preparar();
  await conectar();
  conversas.c1 = [msg(ANA, "", 5, { is_unsupported: true })];
  roteiro = [diz("Por aqui não consigo ouvir áudio. Pode escrever?")];
  await ler();
  const aviso = pedidos[0].messages[0].content[0].text;
  assert(aviso.includes("áudio ou publicação") && pedidos[0].system[0].text.includes(aviso));
  igual(enviados.length, 1);
} });

Deno.test({ name: "cartão do anúncio junto com o texto: o robô responde ao texto, sem falar em áudio", ...opcoes, fn: async () => {
  preparar();
  await conectar();
  conversas.c1 = [msg(ANA, "", 6, { is_unsupported: true }), msg(ANA, "Olá! Tenho interesse no imóvel código 115.", 5)];
  roteiro = [diz("Oi!")];
  await ler();
  igual(JSON.stringify(pedidos[0].messages).includes("não libera"), false);
  igual(enviados.length, 1);
  // Telefone digitado: o cartão de contato que vem junto também sai
  conversas.c1.push(msg(ANA, "+5567999990000", 1), msg(ANA, "", 1));
  roteiro = [diz("Anotado!")];
  await ler();
  igual(JSON.stringify(pedidos.at(-1).messages).includes("enviou um arquivo"), false);
} });

Deno.test({ name: "chave desligada cala o robô até em conversa dele", ...opcoes, fn: async () => {
  preparar();
  await conectar();
  conversas.c1 = [msg(ANA, "oi", 5)];
  roteiro = [diz("Oi!")];
  await ler();
  db.linhas("empresas")[0].config.ia.instagram = false;
  conversas.c1.push(msg(ANA, "e aí?", 0));
  await ler();
  igual([enviados.length, conversa().status], [1, "aguardando"]);
} });

Deno.test({ name: "conversa com defeito não trava as outras; assina uma vez; foto minha tira o robô", ...opcoes, fn: async () => {
  preparar();
  await conectar();
  const antes = db.linhas("canais_whatsapp")[0].sincronizado_em = new Date(Date.now() - 60000).toISOString();
  conversas.ruim = [msg(ANA, "x", 1)];
  conversas.c1 = [msg(ANA, "oi", 5)];
  modo.quebrada = "ruim";
  modo.semAssinar = true;
  roteiro = [diz("Oi!")];
  await ler();
  igual(enviados.length, 1);
  igual(db.linhas("canais_whatsapp")[0].sincronizado_em, antes); // relê do mesmo ponto
  assert(db.linhas("canais_whatsapp")[0].assinatura.includes("no callback"));
  db.linhas("canais_whatsapp")[0].sincronizado_em = new Date(Date.now() - 900000).toISOString();
  await ler();
  assert(db.linhas("canais_whatsapp")[0].sincronizado_em > antes); // depois de 10 min, segue em frente
  igual([modo.assinou, db.linhas("webhook_eventos").length], [1, 1]);
  conversas.c1.push(msg(EU, "", 60, { attachments: { data: [{ image_data: { url: "https://x.cdninstagram.com/b.jpg" } }] } }));
  await ler();
  igual([conversa().status, db.linhas("mensagens").at(-1)!.texto], ["humano", "[foto enviada pelo Instagram]"]);
} });

Deno.test({ name: "reconectar continua de onde parou", ...opcoes, fn: async () => {
  preparar();
  await conectar(3600);
  const c = db.linhas("canais_whatsapp")[0];
  const antes = c.conectado_em;
  await acao({ acao: "instagram_desconectar" });
  await acao({ acao: "instagram_conectar", token: TOKEN });
  igual([c.conectado_em, c.sincronizado_em, c.ativo], [antes, antes, true]);
  c.sincronizado_em = "2026-01-01T00:00:00Z";
  await acao({ acao: "instagram_conectar", token: TOKEN });
  assert(c.conectado_em > antes);
} });

Deno.test("partes puras", () => {
  const longa = partes("ação ".repeat(500));
  assert(longa.length > 2 && longa.every((p) => new TextEncoder().encode(p).length <= 1000));
  igual(longa.join(" "), "ação ".repeat(500).trim());
  assert(partes("x".repeat(2500)).every((p) => p.length <= 1000));
  assert(arquivoDaMeta("https://scontent.cdninstagram.com/a") && arquivoDaMeta("https://lookaside.fbsbx.com/a"));
  for (const u of ["https://evilfbcdn.net/a", "http://x.fbcdn.net/", "https://fbcdn.net.evil.com/", "12345"]) assert(!arquivoDaMeta(u));
  const c = { id: "999", idApp: "app1", usuario: "eu", nome: "" };
  igual(lerMensagem({ id: "1", created_time: "2026-12-18T04:00:00+0000", from: { id: "app1" }, to: { data: [{ id: "5" }] }, message: "a" }, c)?.minha, true);
  igual(lerMensagem({ id: "1" }, c), null);
  const ler = (x: any) => lerMensagem({ id: "1", created_time: "2026-12-18T04:00:00+0000", from: { id: "5" }, message: "", ...x }, c)!.texto;
  assert(ler({ is_unsupported: true }).includes("áudio"));
  igual(ler({ shares: { data: [{ link: "https://www.instagram.com/p/abc/?x=1" }] } }), "[Compartilhou: https://www.instagram.com/p/abc/]");
  igual(ler({ story: { mention: {} } }), "[Mencionou você em um story]");
  igual(ler({ message: "oi", story: { reply_to: {} } }), "oi");
});

Deno.test({ name: "fotos no Direct: formato certo; recusadas, vai a ficha e o robô não mente", ...opcoes, fn: async () => {
  for (const semFoto of [false, true]) {
    preparar();
    await conectar();
    modo.semFoto = semFoto;
    db.linhas("imoveis").push({ id: "i", empresa_id: "emp", codigo: "12", titulo: "Casa", finalidade: "venda", tipo: "Casa", cidade: "Campo Grande", valor: 270000, foto_url: "https://f/1.jpg", ativo: true, crm: { photos: ["https://f/1.jpg", "https://f/2.jpg"] } });
    conversas.c1 = [msg(ANA, "manda foto da 12", 3)];
    roteiro = [usa("enviar_imovel", { codigo: "12" }), diz("Gostou?")];
    await ler();
    const fotos = enviados.filter((e) => e.message.attachment).map((e) => e.message.attachment);
    const lido = JSON.parse(pedidos[1].messages.at(-1).content[0].content);
    igual(enviados.filter((e) => e.message.text?.includes("270.000")).length, 1); // a ficha chega nos dois casos
    igual(fotos, semFoto ? [] : ["https://f/1.jpg", "https://f/2.jpg"].map((url) => ({ type: "image", payload: { url } })));
    igual([lido.fotos, !!lido.aviso], semFoto ? [0, true] : [2, false]);
  }
} });

Deno.test({ name: "resposta interrompida é retomada uma vez só", ...opcoes, fn: async () => {
  preparar();
  await conectar();
  conversas.c1 = [msg(ANA, "oi", 5)];
  roteiro = [diz("Oi!")];
  await ler();
  // Desfaz a resposta, como se o servidor tivesse caído antes de enviar
  const apagar = () => (db.tabelas.mensagens = db.linhas("mensagens").filter((m) => m.direcao === "entrada"));
  apagar();
  conversas.c1.length = 1;
  db.linhas("canais_whatsapp")[0].sincronizado_em = new Date().toISOString();
  const passou = (min: number) => db.linhas("mensagens")[0].criado_em = conversa().ultima_entrada_em = new Date(Date.now() - min * 60000).toISOString();
  conversas = {};
  roteiro = [diz("Desculpe a demora!")];
  passou(0.5);
  await ler();
  igual(enviados.length, 1); // ainda pode estar sendo respondida
  passou(2);
  conversa().robo_ocupado_ate = new Date(Date.now() + 60000).toISOString();
  await ler();
  igual(enviados.length, 1);
  conversa().robo_ocupado_ate = null;
  await ler();
  igual(enviados.at(-1).message.text, "Desculpe a demora!");
  await ler();
  apagar();
  await ler();
  igual(enviados.length, 2);
} });

Deno.test({ name: "conversa parada completa a ficha uma vez por mensagem nova", ...opcoes, fn: async () => {
  preparar();
  await conectar();
  conversas.c1 = [msg(ANA, "oi, tenho 2 filhos", 5)];
  roteiro = [diz("Oi!")];
  await ler();
  conversas = {};
  const passou = (min: number) => conversa().ultima_entrada_em = new Date(Date.now() - min * 60000).toISOString();
  await ler(); // ainda conversando
  igual(pedidos.length, 1);
  conversa().status = "humano";
  passou(4);
  roteiro = [usa("atualizar_ficha", { outros: [{ campo: "Filhos", valor: "2" }] })];
  await ler();
  await ler();
  igual([pedidos.length, enviados.length, db.linhas("crm_clientes")[0].dados.extra], [2, 1, { Filhos: "2" }]);
  // conversa que o robô nunca atendeu é particular: ninguém lê
  conversa().fluxo_estado = {};
  passou(3.5);
  await ler();
  igual(pedidos.length, 2);
} });

Deno.test({ name: "cliente escreve enquanto o robô pensa: uma resposta só, com tudo junto", ...opcoes, fn: async () => {
  preparar();
  await conectar();
  db.linhas("trafego_anuncios").push({ id: "a", empresa_id: "emp", imovel_id: "i115", auditoria: { situacao: "No ar" }, criado_em: "2026-01-01" });
  db.linhas("imoveis").push({ id: "i115", empresa_id: "emp", codigo: "115", tipo: "Casa", bairro: "Jardim Nashville", ativo: true });
  conversas.c1 = [msg(ANA, "Já está alugada", 5)];
  roteiro = [
    usa("atualizar_ficha", { outros: [{ campo: "Imóvel próprio", valor: "alugado" }, { campo: "Telefone", valor: "x" }] }), // anotar na ficha não prende a resposta
    () => (conversas.c1.push(msg(ANA, "Mas quero comprar outra", 0)), diz("Obrigada por avisar.")),
  ];
  await ler();
  igual(enviados.length, 0);
  assert(pedidos[0].system[1].text.includes("casa do Jardim Nashville (código interno 115)") && pedidos[0].system[1].text.includes("primeira mensagem"));
  roteiro = [diz("Que ótimo! Em qual bairro?")];
  await ler();
  igual(enviados.length, 1);
  assert(JSON.stringify(pedidos.at(-1).messages).includes("Mas quero comprar outra"));
} });

Deno.test({ name: "dúvida ao corretor: avisa, ele responde pelo Instagram e o robô continua sabendo", ...opcoes, fn: async () => {
  preparar();
  await conectar();
  conversas.c1 = [msg(ANA, "Qual o endereço da 115?", 5)];
  roteiro = [usa("perguntar_ao_corretor", { pergunta: "Qual o endereço do cód. 115?" }), diz("Vou confirmar com o Rodrigo e te respondo por aqui.")];
  await ler();
  igual([enviados.length, conversa().status, conversa().fluxo_estado.pergunta.texto], [1, "bot", "Qual o endereço do cód. 115?"]);
  conversas.c1.push(msg(EU, "Rua das Flores, 41", 60));
  await ler();
  igual([conversa().status, !!conversa().fluxo_estado.pergunta.respondida_em], ["bot", true]);
  conversas.c1.push(msg(ANA, "Obrigado", 0));
  roteiro = [diz("Por nada! Quer marcar uma visita?")];
  await ler();
  igual(enviados.length, 2);
  assert(pedidos.at(-1).system[1].text.includes('vale mais que o catálogo:\n- "Rua das Flores, 41"'));
  // Passada a janela da resposta, mensagem do corretor volta a significar que ele assumiu
  conversa().fluxo_estado.pergunta.respondida_em = new Date(Date.now() - 20 * 60e3).toISOString();
  conversas.c1.push(msg(EU, "Deixa que eu continuo daqui", 50));
  await ler();
  igual(conversa().status, "humano");
} });

Deno.test({ name: "cartão automático do Instagram não tira o robô; código do imóvel nunca chega ao cliente", ...opcoes, fn: async () => {
  preparar();
  await conectar();
  db.linhas("imoveis").push({ id: "i115", empresa_id: "emp", codigo: "115", tipo: "Casa", bairro: "Jardim Nashville", ativo: true });
  conversas.c1 = [msg(ANA, "Olá! Tenho interesse no imóvel código 115.", 70), msg(EU, "", 60)];
  roteiro = [diz("Oi! O imóvel 115 custa R$ 259.000. Veja: https://site.com/imovel/115")];
  await ler();
  await ler();
  igual([conversa().status, enviados.length], ["bot", 1]);
  igual(JSON.stringify(enviados[0]).includes("A casa do Jardim Nashville custa R$ 259.000. Veja: https://site.com/imovel/115"), true);
} });

Deno.test({ name: "foto de perfil: guarda cópia, não repete, mantém se a Meta falhar e tira se a pessoa tirou", ...opcoes, fn: async () => {
  preparar();
  await conectar();
  const vencida = new Date(Date.now() - 1000).toISOString();
  const c: any = { id: "k", empresa_id: "emp", wa_id: "ig:555", nome: "Ana", interno: false, foto_vence: vencida };
  db.linhas("contatos").push(c, { id: "z", empresa_id: "emp", wa_id: "5567999990000", interno: false, foto_vence: vencida });
  await ler();
  await ler();
  igual([c.foto, Object.keys(db.arquivos), modo.pediuFoto], ["emp/k.jpg", ["perfis/emp/k.jpg"], 1]);
  c.foto_vence = vencida, modo.fotoFalha = true;
  await ler();
  await ler();
  igual([c.foto, modo.pediuFoto], ["emp/k.jpg", 2]);
  c.foto_vence = vencida, modo.fotoFalha = false, modo.semPerfil = true;
  await ler();
  igual([c.foto, Object.keys(db.arquivos)], [null, []]);
} });
