// Teste de ponta a ponta do webhook: banco em memória + Graph API simulada.
// deno-lint-ignore-file no-explicit-any
import { deepStrictEqual as assertEquals, ok as assert } from "node:assert";
import { BancoFalso } from "../_shared/teste/banco_falso.ts";

Deno.env.set("WA_APP_SECRET", "segredo");
Deno.env.set("WA_VERIFY_TOKEN", "verifica");
Deno.env.set("WA_GRAPH_BASE", "https://graph.teste");
Deno.env.set("WA_ATRASO_DIGITANDO", "0");
const { tratarRequisicao } = await import("./handler.ts");

// ---- Graph API simulada ----
const enviados: any[] = [];
let n = 0;
globalThis.fetch = ((url: string, init?: RequestInit) => {
  const corpo = init?.body ? JSON.parse(String(init.body)) : {};
  if (String(url).startsWith("https://graph.teste/") && corpo.status !== "read") {
    enviados.push(corpo);
    return Promise.resolve(new Response(JSON.stringify({ messages: [{ id: `wamid.out.${++n}` }] })));
  }
  return Promise.resolve(new Response(JSON.stringify({ success: true })));
}) as typeof fetch;

// ---- Dados iniciais ----
const db = new BancoFalso();
db.linhas("empresas").push({ id: "emp", nome: "Rodrigo Amaral Imóveis", segmento: "imobiliario", config: {} });
db.linhas("canais_whatsapp").push({ id: "canal", empresa_id: "emp", phone_number_id: "PNID", waba_id: "W", ativo: true });
db.linhas("canais_segredos").push({ canal_id: "canal", access_token: "tok" });
db.linhas("imoveis").push({
  id: "im12", empresa_id: "emp", codigo: "12", titulo: "Casa no Tiradentes", finalidade: "venda",
  valor: 450000, quartos: 3, foto_url: "https://fotos.exemplo/12.jpg", ativo: true,
});

async function assinar(bruto: string) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode("segredo"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const s = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(bruto)));
  return "sha256=" + Array.from(s).map((b) => b.toString(16).padStart(2, "0")).join("");
}

let seqMsg = 0;
async function chega(msg: Record<string, unknown>, wamid = `wamid.in.${++seqMsg}`) {
  const corpo = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{
      changes: [{
        field: "messages",
        value: {
          metadata: { phone_number_id: "PNID" },
          contacts: [{ profile: { name: "Ana Souza" }, wa_id: "5567988887777" }],
          messages: [{ from: "5567988887777", id: wamid, timestamp: String(Math.floor(Date.now() / 1000)), ...msg }],
        },
      }],
    }],
  });
  const r = await tratarRequisicao(
    new Request("https://f/whatsapp-webhook", { method: "POST", body: corpo, headers: { "x-hub-signature-256": await assinar(corpo) } }),
    db as any,
  );
  assertEquals(r.status, 200);
  return wamid;
}
const texto = (body: string) => ({ type: "text", text: { body } });
const clique = (id: string, title: string) => ({ type: "interactive", interactive: { type: "button_reply", button_reply: { id, title } } });

Deno.test("verificação GET e assinatura inválida", async () => {
  const ok = await tratarRequisicao(new Request("https://f/?hub.mode=subscribe&hub.verify_token=verifica&hub.challenge=123"), db as any);
  assertEquals(await ok.text(), "123");
  const ruim = await tratarRequisicao(new Request("https://f/?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1"), db as any);
  assertEquals(ruim.status, 403);
  const semAss = await tratarRequisicao(new Request("https://f/", { method: "POST", body: "{}" }), db as any);
  assertEquals(semAss.status, 401);
});

Deno.test("conversa completa: código do imóvel → qualificação → lead → humano", async () => {
  const primeira = await chega(texto("Olá! Tenho interesse no imóvel cód. 12"));
  assertEquals(enviados.length, 2);
  assertEquals(enviados[0].type, "image");
  assert(enviados[0].image.caption.includes("Casa no Tiradentes"));
  assertEquals(enviados[1].interactive.type, "button");
  assert(enviados[1].interactive.body.text.startsWith("Olá, Ana!"));

  // A Meta reenviou o mesmo evento: nada muda
  await chega(texto("Olá! Tenho interesse no imóvel cód. 12"), primeira);
  assertEquals(enviados.length, 2);

  await chega(clique("comprar", "Comprar imóvel"));
  assertEquals(enviados.at(-1).interactive.type, "list");
  await chega(texto("2"));
  await chega(clique("q2", "2 quartos"));
  assertEquals(enviados.at(-1).text.body, "Em qual bairro ou região você procura?");
  await chega(texto("Tiradentes"));
  await chega({ type: "interactive", interactive: { type: "list_reply", list_reply: { id: "250a500", title: "R$ 250 a 500 mil" } } });
  await chega(texto("à vista"));

  const conversa = db.linhas("conversas")[0];
  assertEquals(conversa.status, "aguardando");
  const [lead] = db.linhas("leads");
  assertEquals(lead.dados.tipo, "Apartamento");
  assertEquals(lead.dados.pagamento, "À vista");
  assertEquals(lead.dados.imovel, "12 – Casa no Tiradentes");
  assertEquals(db.linhas("contatos")[0].nome, "Ana Souza");

  // Com a conversa na fila do humano, o robô fica quieto
  const antes = enviados.length;
  await chega(texto("oi, alguém aí?"));
  assertEquals(enviados.length, antes);
  assertEquals(conversa.nao_lidas, 8);

  // Histórico: entradas e saídas gravadas
  const msgs = db.linhas("mensagens");
  assertEquals(msgs.filter((m) => m.direcao === "entrada").length, 8);
  assertEquals(msgs.filter((m) => m.direcao === "saida").length, antes);
});

Deno.test("status de entrega atualiza a mensagem", async () => {
  const corpo = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "PNID" }, statuses: [{ id: "wamid.out.1", status: "read" }] } }] }],
  });
  await tratarRequisicao(new Request("https://f/", { method: "POST", body: corpo, headers: { "x-hub-signature-256": await assinar(corpo) } }), db as any);
  assertEquals(db.linhas("mensagens").find((m) => m.wa_message_id === "wamid.out.1")?.status, "lida");
});
