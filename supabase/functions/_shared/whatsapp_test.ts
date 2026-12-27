import { deepStrictEqual as assertEquals, ok as assert } from "node:assert";
import { assinaturaValida, extrairEventos, outroFormatoBR, payloadSaida, payloadTemplate } from "./whatsapp.ts";
import { fichaDoImovel } from "./imoveis.ts";

const corpo = {
  object: "whatsapp_business_account",
  entry: [{
    id: "WABA",
    changes: [{
      field: "messages",
      value: {
        messaging_product: "whatsapp",
        metadata: { display_phone_number: "556799999999", phone_number_id: "PNID" },
        contacts: [{ profile: { name: "Ana Souza" }, wa_id: "5567988887777" }],
        messages: [
          { from: "5567988887777", id: "wamid.A", timestamp: "1765230000", type: "text", text: { body: "Oi, cód. 12" } },
          {
            from: "5567988887777", id: "wamid.B", timestamp: "1765230001", type: "interactive",
            interactive: { type: "button_reply", button_reply: { id: "comprar", title: "Comprar imóvel" } },
          },
          {
            from: "5567988887777", id: "wamid.C", timestamp: "1765230002", type: "image",
            image: { id: "MID", mime_type: "image/jpeg", caption: "fachada" },
          },
        ],
        statuses: [{ id: "wamid.X", status: "read", recipient_id: "5567988887777" }],
      },
    }],
  }],
};

Deno.test("extrai mensagens e status do webhook", () => {
  const evs = extrairEventos(corpo);
  assertEquals(evs.length, 4);
  const [a, b, c, s] = evs;
  assert(a.tipo === "mensagem" && a.texto === "Oi, cód. 12" && a.nome === "Ana Souza" && a.phone_number_id === "PNID");
  assert(b.tipo === "mensagem" && b.id_opcao === "comprar" && b.texto === "Comprar imóvel");
  assert(c.tipo === "mensagem" && c.midia_id === "MID" && c.texto === "fachada");
  assert(s.tipo === "status" && s.status === "lida" && s.wa_message_id === "wamid.X");
  assertEquals(extrairEventos({ object: "page" }), []);
});

Deno.test("valida assinatura HMAC da Meta", async () => {
  const segredo = "segredo-do-app";
  const bruto = JSON.stringify(corpo);
  const chave = await crypto.subtle.importKey("raw", new TextEncoder().encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", chave, new TextEncoder().encode(bruto)));
  const hex = Array.from(sig).map((b) => b.toString(16).padStart(2, "0")).join("");
  assert(await assinaturaValida(bruto, `sha256=${hex}`, segredo));
  assert(!(await assinaturaValida(bruto + " ", `sha256=${hex}`, segredo)));
  assert(!(await assinaturaValida(bruto, null, segredo)));
});

Deno.test("monta botões e listas dentro dos limites da Meta", () => {
  const p = payloadSaida("55", {
    tipo: "botoes",
    texto: "Escolha",
    opcoes: [1, 2, 3, 4].map((i) => ({ id: `o${i}`, titulo: `Opção número ${i} bem comprida` })),
  // deno-lint-ignore no-explicit-any
  }) as any;
  assertEquals(p.interactive.action.buttons.length, 3);
  assert(p.interactive.action.buttons.every((b: { reply: { title: string } }) => b.reply.title.length <= 20));

  // deno-lint-ignore no-explicit-any
  const t = payloadTemplate("55", "retorno_contato", "pt_BR", ["Ana"]) as any;
  assertEquals(t.template.components[0].parameters[0], { type: "text", text: "Ana" });
});

Deno.test("ficha do imóvel", () => {
  const f = fichaDoImovel({
    codigo: "12", titulo: "Casa no Tiradentes", finalidade: "venda", tipo: "Casa",
    bairro: "Tiradentes", cidade: "Campo Grande", valor: 450000, quartos: 3, area_m2: 180,
    link: "https://exemplo.com/12",
  });
  assert(f.includes("*Casa no Tiradentes*"));
  assert(f.includes("Cód. 12 · Casa")); // sem página própria, o código é o único jeito de saber qual é
  assert(/R\$\s?450\.000/.test(f));
  assert(f.includes("3 quartos · 180 m²"));
});

Deno.test("com site próprio, só o link do site sai para o cliente", () => {
  const i = {
    codigo: "A 1", titulo: "Casa", finalidade: "venda" as const, valor: 450000, link: "https://imovon.com.br/x",
    descricao: "✅ Quintal\nVeja em https://portal.com/1 ou www.outro.com.br\n" + "x".repeat(1200),
  };
  const f = fichaDoImovel(i, "https://meusite.app/");
  assertEquals(f.match(/https?:\/\/\S+|www\.\S+/g), ["https://meusite.app/imovel/A%201"]);
  assert(f.indexOf("meusite") < 300); // não some no corte da legenda
  assert(fichaDoImovel(i).includes("imovon")); // sem site, como antes
});

Deno.test("outroFormatoBR: põe ou tira o 9 do celular brasileiro", () => {
  assertEquals(outroFormatoBR("556791249793"), "5567991249793");
  assertEquals(outroFormatoBR("5567993131112"), "556793131112");
  assertEquals(outroFormatoBR("556733214455"), null); // fixo
  assertEquals(outroFormatoBR("15551878777"), null);
});
