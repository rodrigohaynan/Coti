// Fluxos prontos por segmento. São usados quando a empresa ainda não
// cadastrou um fluxo próprio — e servem de modelo no painel.
import type { Fluxo } from "./motor.ts";

export const FLUXO_IMOBILIARIO: Fluxo = {
  inicio: "boas_vindas",
  max_tentativas: 2,
  passos: {
    boas_vindas: {
      tipo: "botoes",
      texto:
        "Olá{{nome_virgula}}! 👋 Aqui é o atendimento de {{empresa}}.\nPara te ajudar mais rápido, me conta: o que você procura?",
      opcoes: [
        { id: "comprar", titulo: "Comprar imóvel" },
        { id: "alugar", titulo: "Alugar imóvel" },
        { id: "vender", titulo: "Vender/alugar o meu" },
      ],
      salvar_em: "interesse",
      proximo: { comprar: "tipo", alugar: "tipo", vender: "cap_tipo" },
    },

    // ---- Quem quer comprar ou alugar ----
    tipo: {
      tipo: "lista",
      texto: "Qual tipo de imóvel?",
      botao: "Escolher tipo",
      opcoes: [
        { id: "casa", titulo: "Casa" },
        { id: "apto", titulo: "Apartamento" },
        { id: "terreno", titulo: "Terreno" },
        { id: "comercial", titulo: "Comercial" },
        { id: "rural", titulo: "Chácara / Rural" },
      ],
      salvar_em: "tipo",
      proximo: "regiao",
    },
    regiao: {
      tipo: "pergunta",
      texto: "Em qual bairro ou região você procura?",
      salvar_em: "regiao",
      proximo: "faixa_qual",
    },
    faixa_qual: {
      tipo: "condicao",
      variavel: "interesse",
      casos: { "Alugar imóvel": "faixa_aluguel" },
      senao: "faixa_compra",
    },
    faixa_compra: {
      tipo: "lista",
      texto: "Qual a faixa de valor?",
      botao: "Escolher faixa",
      opcoes: [
        { id: "ate250", titulo: "Até R$ 250 mil" },
        { id: "250a500", titulo: "R$ 250 a 500 mil" },
        { id: "500a1m", titulo: "R$ 500 mil a 1 milhão" },
        { id: "mais1m", titulo: "Acima de R$ 1 milhão" },
      ],
      salvar_em: "faixa",
      proximo: "pagamento",
    },
    faixa_aluguel: {
      tipo: "lista",
      texto: "Até quanto pretende pagar de aluguel por mês?",
      botao: "Escolher faixa",
      opcoes: [
        { id: "ate1500", titulo: "Até R$ 1.500" },
        { id: "1500a3000", titulo: "R$ 1.500 a 3.000" },
        { id: "3000a5000", titulo: "R$ 3.000 a 5.000" },
        { id: "mais5000", titulo: "Acima de R$ 5.000" },
      ],
      salvar_em: "faixa",
      proximo: "resumo_aluguel",
    },
    pagamento: {
      tipo: "botoes",
      texto: "Como pretende pagar?",
      opcoes: [
        { id: "financiamento", titulo: "Financiamento" },
        { id: "vista", titulo: "À vista" },
        { id: "nao_sei", titulo: "Ainda não sei" },
      ],
      salvar_em: "pagamento",
      proximo: "resumo_compra",
    },
    resumo_compra: {
      tipo: "mensagem",
      texto:
        "Perfeito! Anotei aqui:\n• {{tipo}} em {{regiao}}\n• Faixa: {{faixa}}\n• Pagamento: {{pagamento}}",
      proximo: "lead",
    },
    resumo_aluguel: {
      tipo: "mensagem",
      texto: "Perfeito! Anotei aqui:\n• {{tipo}} para alugar em {{regiao}}\n• Até {{faixa}} por mês",
      proximo: "lead",
    },

    // ---- Quem quer anunciar o próprio imóvel ----
    cap_tipo: {
      tipo: "lista",
      texto: "Ótimo! Qual tipo de imóvel você quer anunciar?",
      botao: "Escolher tipo",
      opcoes: [
        { id: "casa", titulo: "Casa" },
        { id: "apto", titulo: "Apartamento" },
        { id: "terreno", titulo: "Terreno" },
        { id: "comercial", titulo: "Comercial" },
        { id: "rural", titulo: "Chácara / Rural" },
      ],
      salvar_em: "tipo",
      proximo: "cap_local",
    },
    cap_local: {
      tipo: "pergunta",
      texto: "Em qual bairro e cidade ele fica?",
      salvar_em: "regiao",
      proximo: "cap_msg",
    },
    cap_msg: {
      tipo: "mensagem",
      texto: "Anotado: {{tipo}} em {{regiao}}. Vamos agendar uma avaliação sem compromisso!",
      proximo: "lead",
    },

    // ---- Final comum ----
    lead: { tipo: "acao", acao: "criar_lead", proximo: "transferir" },
    transferir: {
      tipo: "transferir",
      texto:
        "Já separei tudo e vou te passar para o corretor, que continua por aqui mesmo. Em instantes ele te responde! 🏡",
    },
  },
};

export const FLUXO_JURIDICO: Fluxo = {
  inicio: "boas_vindas",
  max_tentativas: 2,
  passos: {
    boas_vindas: {
      tipo: "botoes",
      texto:
        "Olá{{nome_virgula}}! Aqui é o atendimento de {{empresa}}. ⚖️\nComo podemos ajudar?",
      opcoes: [
        { id: "novo", titulo: "Novo atendimento" },
        { id: "andamento", titulo: "Meu processo" },
        { id: "outro", titulo: "Outro assunto" },
      ],
      salvar_em: "motivo",
      proximo: { novo: "area", andamento: "proc_nome", outro: "transferir" },
    },
    area: {
      tipo: "lista",
      texto: "Sobre qual área é o seu caso?",
      botao: "Escolher área",
      opcoes: [
        { id: "trabalhista", titulo: "Trabalhista" },
        { id: "familia", titulo: "Família" },
        { id: "previdenciario", titulo: "Previdenciário" },
        { id: "civel", titulo: "Cível / Consumidor" },
        { id: "administrativo", titulo: "Administrativo" },
        { id: "criminal", titulo: "Criminal" },
        { id: "outra", titulo: "Outra / Não sei" },
      ],
      salvar_em: "area",
      proximo: "nome",
    },
    nome: {
      tipo: "pergunta",
      texto: "Qual o seu nome completo?",
      salvar_em: "nome_completo",
      proximo: "aviso",
    },
    // Por sigilo, o robô não pede detalhes do caso.
    aviso: {
      tipo: "mensagem",
      texto:
        "Obrigado, {{nome_completo}}. Por segurança e sigilo, *não envie detalhes do caso por aqui ainda* — a advogada vai conversar com você diretamente.",
      proximo: "lead",
    },
    proc_nome: {
      tipo: "pergunta",
      texto: "Para localizar seu processo, informe o seu nome completo:",
      salvar_em: "nome_completo",
      proximo: "lead",
    },
    lead: { tipo: "acao", acao: "criar_lead", proximo: "transferir" },
    transferir: {
      tipo: "transferir",
      texto: "Pronto! Sua solicitação entrou na fila e logo alguém da equipe responde por aqui.",
    },
  },
};

export const FLUXO_GERAL: Fluxo = {
  inicio: "boas_vindas",
  passos: {
    boas_vindas: {
      tipo: "pergunta",
      texto: "Olá{{nome_virgula}}! 👋 Aqui é {{empresa}}. Como podemos ajudar?",
      salvar_em: "assunto",
      proximo: "lead",
    },
    lead: { tipo: "acao", acao: "criar_lead", proximo: "transferir" },
    transferir: { tipo: "transferir", texto: "Obrigado! Já te respondemos por aqui." },
  },
};

export function fluxoPadrao(segmento: string): Fluxo {
  if (segmento === "imobiliario") return FLUXO_IMOBILIARIO;
  if (segmento === "juridico") return FLUXO_JURIDICO;
  return FLUXO_GERAL;
}
