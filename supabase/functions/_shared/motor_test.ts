import { deepStrictEqual as assertEquals, ok as assert } from "node:assert";
import {
  casarOpcao,
  detectarCodigoImovel,
  iniciar,
  normalizar,
  responder,
  validarFluxo,
} from "./motor.ts";
import { FLUXO_GERAL, FLUXO_IMOBILIARIO, FLUXO_JURIDICO } from "./fluxos_padrao.ts";

const vars0 = { nome_virgula: ", Ana", empresa: "Rodrigo Amaral Imóveis" };

Deno.test("fluxos padrão são válidos", () => {
  for (const f of [FLUXO_IMOBILIARIO, FLUXO_JURIDICO, FLUXO_GERAL]) {
    assertEquals(validarFluxo(f), []);
  }
});

Deno.test("imobiliário: caminho completo de compra gera lead e transfere", () => {
  let r = iniciar(FLUXO_IMOBILIARIO, vars0);
  assertEquals(r.saidas[0].tipo, "botoes");
  assert((r.saidas[0] as { texto: string }).texto.includes("Olá, Ana!"));

  r = responder(FLUXO_IMOBILIARIO, r.estado, { id_opcao: "comprar" });
  assertEquals(r.saidas[0].tipo, "lista");
  r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: "2" }); // Apartamento
  r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: "Centro, Campo Grande" });
  assertEquals((r.saidas[0] as { texto: string }).texto, "Qual a faixa de valor?");
  r = responder(FLUXO_IMOBILIARIO, r.estado, { id_opcao: "250a500" });
  r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: "financiamento" });

  assert(r.finalizado);
  const lead = r.efeitos.find((e) => e.tipo === "criar_lead");
  assert(lead && lead.tipo === "criar_lead");
  assertEquals(lead.dados.tipo, "Apartamento");
  assertEquals(lead.dados.regiao, "Centro, Campo Grande");
  assertEquals(lead.dados.faixa, "R$ 250 a 500 mil");
  assertEquals(lead.dados.pagamento, "Financiamento");
  assert(r.efeitos.some((e) => e.tipo === "transferir"));
  assert(r.saidas.some((s) => s.tipo === "texto" && s.texto.includes("Apartamento em Centro")));
});

Deno.test("imobiliário: aluguel pula a pergunta de pagamento", () => {
  let r = iniciar(FLUXO_IMOBILIARIO, vars0);
  r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: "quero alugar" });
  r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: "casa" });
  r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: "Tiradentes" });
  assert((r.saidas[0] as { texto: string }).texto.includes("aluguel"));
  r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: "1" });
  assert(r.finalizado);
  assert(r.efeitos.some((e) => e.tipo === "criar_lead"));
});

Deno.test("resposta inválida repete a pergunta e depois transfere", () => {
  let r = iniciar(FLUXO_IMOBILIARIO, vars0);
  r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: "bom dia" });
  assertEquals(r.saidas.length, 2);
  assertEquals(r.estado.tentativas, 1);
  r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: "?" });
  assertEquals(r.estado.tentativas, 2);
  r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: "hein" });
  assert(r.finalizado);
  assert(r.efeitos.some((e) => e.tipo === "transferir"));
});

Deno.test("comandos globais: atendente e menu", () => {
  let r = iniciar(FLUXO_IMOBILIARIO, vars0);
  r = responder(FLUXO_IMOBILIARIO, r.estado, { id_opcao: "comprar" });
  const humano = responder(FLUXO_IMOBILIARIO, r.estado, { texto: "Atendente" });
  assert(humano.finalizado);
  const menu = responder(FLUXO_IMOBILIARIO, r.estado, { texto: "menu" });
  assertEquals(menu.estado.passo, "boas_vindas");
});

Deno.test("jurídico: novo atendimento não pede detalhes do caso", () => {
  let r = iniciar(FLUXO_JURIDICO, { nome_virgula: "", empresa: "ASPRA-MS" });
  r = responder(FLUXO_JURIDICO, r.estado, { id_opcao: "novo" });
  r = responder(FLUXO_JURIDICO, r.estado, { texto: "Família" });
  r = responder(FLUXO_JURIDICO, r.estado, { texto: "Maria da Silva" });
  assert(r.finalizado);
  assert(r.saidas.some((s) => s.tipo === "texto" && s.texto.includes("sigilo")));
  const lead = r.efeitos.find((e) => e.tipo === "criar_lead");
  assert(lead && lead.tipo === "criar_lead" && lead.dados.area === "Família");
});

Deno.test("casarOpcao ignora acentos e maiúsculas", () => {
  const ops = [{ id: "vista", titulo: "À vista" }, { id: "fin", titulo: "Financiamento" }];
  assertEquals(casarOpcao(ops, { texto: "a VISTA" })?.id, "vista");
  assertEquals(casarOpcao(ops, { texto: "2" })?.id, "fin");
  assertEquals(casarOpcao(ops, { texto: "9" }), undefined);
  assertEquals(normalizar("  Olá,   Mundo! "), "ola mundo");
});

Deno.test("detecta código de imóvel na mensagem", () => {
  assertEquals(detectarCodigoImovel("Olá! Tenho interesse no imóvel cód. 123"), "123");
  assertEquals(detectarCodigoImovel("ref: AP-45"), "AP-45");
  assertEquals(detectarCodigoImovel("Código 7"), "7");
  assertEquals(detectarCodigoImovel("bom dia, tudo bem?"), null);
});

Deno.test("validarFluxo aponta erros comuns", () => {
  const erros = validarFluxo({
    inicio: "a",
    passos: {
      a: {
        tipo: "botoes",
        texto: "x",
        opcoes: [{ id: "1", titulo: "Um título grande demais aqui" }],
        proximo: "nao_existe",
      },
    },
  });
  assertEquals(erros.length, 2);
});
