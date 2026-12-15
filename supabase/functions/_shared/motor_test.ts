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
import { varsDoImovel } from "./imoveis.ts";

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
  r = responder(FLUXO_IMOBILIARIO, r.estado, { id_opcao: "q2" });
  r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: "Centro, Campo Grande" });
  assertEquals((r.saidas[0] as { texto: string }).texto, "Qual a faixa de valor?");
  r = responder(FLUXO_IMOBILIARIO, r.estado, { id_opcao: "250a500" });
  r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: "à vista" });

  assert(r.finalizado);
  const lead = r.efeitos.find((e) => e.tipo === "criar_lead");
  assert(lead && lead.tipo === "criar_lead");
  assertEquals(lead.dados.tipo, "Apartamento");
  assertEquals(lead.dados.regiao, "Centro, Campo Grande");
  assertEquals(lead.dados.faixa, "R$ 250 a 500 mil");
  assertEquals(lead.dados.pagamento, "À vista");
  assertEquals(lead.dados.quartos, "2 quartos");
  assert(r.efeitos.some((e) => e.tipo === "transferir"));
  assert(r.saidas.some((s) => s.tipo === "texto" && s.texto.includes("Apartamento 2 quartos em Centro")));
});

Deno.test("imobiliário: aluguel pula a pergunta de pagamento", () => {
  let r = iniciar(FLUXO_IMOBILIARIO, vars0);
  r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: "quero alugar" });
  r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: "casa" });
  r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: "3 ou mais" });
  r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: "Tiradentes" });
  assert((r.saidas[0] as { texto: string }).texto.includes("aluguel"));
  r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: "1" });
  r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: "seguro-fiança" });
  r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: "imediata" });
  assert(r.finalizado);
  assert(r.efeitos.some((e) => e.tipo === "criar_lead"));
});

Deno.test("imobiliário: financiamento coleta os dados da simulação Caixa", () => {
  let r = iniciar(FLUXO_IMOBILIARIO, vars0);
  for (const t of ["comprar", "terreno", "Centro", "1", "financiamento", "Ana Souza Lima"]) {
    r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: t });
  }
  assertEquals(r.estado.passo, "fin_cpf");
  r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: "123.456.789-00" }); // CPF inválido
  assertEquals(r.estado.passo, "fin_cpf");
  for (const t of ["529.982.247-25", "15/03/1988", "outro número", "67 99999-0000", "6500", "sim, 3 anos", "não, só eu",
    "comprar usado", "350000", "Campo Grande/MS", "não", "não tenho", "1", "20000", "30000", "não", "quero abrir"]) {
    r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: t });
  }
  assert(r.finalizado);
  const lead = r.efeitos.find((e) => e.tipo === "criar_lead");
  assert(lead && lead.tipo === "criar_lead");
  assertEquals(lead.dados.fin_renda, "6500");
  assertEquals(lead.dados.fin_fgts_saldo, "20000");
  assertEquals(lead.dados.fin_nascimento, "15/03/1988");
  assertEquals(lead.dados.fin_cpf, "529.982.247-25");
  assertEquals(lead.dados.fin_conta_caixa, "Quero abrir");
  assertEquals(lead.dados.fin_telefone, "67 99999-0000");
  const valorRuim = responder(FLUXO_IMOBILIARIO, { passo: "fin_valor", vars: {} }, { texto: "uns trezentos" });
  assertEquals(valorRuim.estado.passo, "fin_valor");
});

Deno.test("imobiliário: vindo de um cód., pula o que já se sabe do imóvel", () => {
  const vars = {
    ...vars0,
    ...varsDoImovel({
      codigo: "111", titulo: "Casa Santa Emília", finalidade: "venda", tipo: "Casa", condicao: "usado",
      bairro: "Santa Emília", cidade: "Campo Grande", uf: "MS", valor: 270000, quartos: 2,
    }),
  };
  let r = iniciar(FLUXO_IMOBILIARIO, vars);
  assertEquals(r.estado.passo, "pagamento");
  r = responder(FLUXO_IMOBILIARIO, r.estado, { id_opcao: "financiamento" });
  assertEquals(r.estado.passo, "fin_nome");
  for (const t of ["Ana Souza", "52998224725", "15/03/1988", "este whatsapp", "6500", "menos de 3", "não, só eu"]) {
    r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: t });
  }
  assertEquals(r.estado.passo, "fin_beneficio"); // categoria, valor e cidade já vieram do imóvel
  for (const t of ["não", "não tenho", "1", "0", "não", "1"]) {
    r = responder(FLUXO_IMOBILIARIO, r.estado, { texto: t });
  }
  assert(r.finalizado);
  const resumo = r.saidas.find((s) => s.tipo === "texto" && s.texto.startsWith("Prontinho"));
  assert(resumo && resumo.tipo === "texto" && resumo.texto.includes("Casa em Santa Emília – Campo Grande/MS (Comprar usado)"));
  assert(resumo.texto.includes("R$ 270000"));

  // imóvel de aluguel vai direto para garantia
  const r2 = iniciar(FLUXO_IMOBILIARIO, { ...vars0, ...varsDoImovel({ codigo: "5", titulo: "Apto", finalidade: "aluguel" }) });
  assertEquals(r2.estado.passo, "garantia");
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
