// Fluxos prontos por segmento. São usados quando a empresa ainda não
// cadastrou um fluxo próprio — e servem de modelo no painel.
import type { Fluxo } from "./motor.ts";

export const FLUXO_IMOBILIARIO: Fluxo = {
  "inicio": "origem",
  "max_tentativas": 2,
  "passos": {
    "origem": {
      "tipo": "condicao",
      "variavel": "imovel_codigo",
      "casos": {
        "": "boas_vindas",
      },
      "senao": "imovel_finalidade",
    },
    "imovel_finalidade": {
      "tipo": "condicao",
      "variavel": "interesse",
      "casos": {
        "Alugar imóvel": "garantia",
      },
      "senao": "pagamento",
    },
    "boas_vindas": {
      "tipo": "botoes",
      "texto":
        "Olá{{nome_virgula}}! 👋 Aqui é o atendimento de {{empresa}}.\nPara te ajudar mais rápido, me conta: o que você procura?",
      "opcoes": [
        {
          "id": "comprar",
          "titulo": "Comprar imóvel",
        },
        {
          "id": "alugar",
          "titulo": "Alugar imóvel",
        },
        {
          "id": "vender",
          "titulo": "Vender/alugar o meu",
        },
      ],
      "salvar_em": "interesse",
      "proximo": {
        "comprar": "tipo",
        "alugar": "tipo",
        "vender": "cap_tipo",
      },
    },
    "tipo": {
      "tipo": "lista",
      "texto": "Qual tipo de imóvel?",
      "botao": "Escolher tipo",
      "opcoes": [
        {
          "id": "casa",
          "titulo": "Casa",
        },
        {
          "id": "apto",
          "titulo": "Apartamento",
        },
        {
          "id": "condominio",
          "titulo": "Casa em condomínio",
        },
        {
          "id": "terreno",
          "titulo": "Terreno",
        },
        {
          "id": "comercial",
          "titulo": "Comercial",
        },
        {
          "id": "rural",
          "titulo": "Chácara / Rural",
        },
      ],
      "salvar_em": "tipo",
      "proximo": "quartos_qual",
    },
    "quartos_qual": {
      "tipo": "condicao",
      "variavel": "tipo",
      "casos": {
        "Terreno": "regiao",
        "Comercial": "regiao",
      },
      "senao": "quartos",
    },
    "quartos": {
      "tipo": "botoes",
      "texto": "Quantos quartos, no mínimo?",
      "opcoes": [
        {
          "id": "q1",
          "titulo": "1 quarto",
        },
        {
          "id": "q2",
          "titulo": "2 quartos",
        },
        {
          "id": "q3",
          "titulo": "3 ou mais",
        },
      ],
      "salvar_em": "quartos",
      "proximo": "regiao",
    },
    "regiao": {
      "tipo": "pergunta",
      "texto": "Em qual bairro ou região você procura?",
      "salvar_em": "regiao",
      "proximo": "faixa_qual",
    },
    "faixa_qual": {
      "tipo": "condicao",
      "variavel": "interesse",
      "casos": {
        "Alugar imóvel": "faixa_aluguel",
      },
      "senao": "faixa_compra",
    },
    "faixa_compra": {
      "tipo": "lista",
      "texto": "Qual a faixa de valor?",
      "botao": "Escolher faixa",
      "opcoes": [
        {
          "id": "ate250",
          "titulo": "Até R$ 250 mil",
        },
        {
          "id": "250a500",
          "titulo": "R$ 250 a 500 mil",
        },
        {
          "id": "500a1m",
          "titulo": "R$ 500 mil a 1 milhão",
        },
        {
          "id": "mais1m",
          "titulo": "Acima de R$ 1 milhão",
        },
      ],
      "salvar_em": "faixa",
      "proximo": "pagamento",
    },
    "pagamento": {
      "tipo": "botoes",
      "texto": "Como pretende pagar?",
      "opcoes": [
        {
          "id": "financiamento",
          "titulo": "Financiamento",
        },
        {
          "id": "vista",
          "titulo": "À vista",
        },
        {
          "id": "nao_sei",
          "titulo": "Ainda não sei",
        },
      ],
      "salvar_em": "pagamento",
      "proximo": {
        "financiamento": "fin_intro",
        "vista": "resumo_compra",
        "nao_sei": "fin_oferta",
      },
    },
    "fin_oferta": {
      "tipo": "botoes",
      "texto":
        "Sem problema! Quer que eu já levante os dados para uma *simulação de financiamento na Caixa*? Leva uns 2 minutos e você descobre quanto fica a parcela.",
      "opcoes": [
        {
          "id": "sim",
          "titulo": "Quero simular",
        },
        {
          "id": "nao",
          "titulo": "Agora não",
        },
      ],
      "proximo": {
        "sim": "fin_intro",
        "nao": "resumo_compra",
      },
    },
    "fin_intro": {
      "tipo": "mensagem",
      "texto":
        "Ótimo! Vou fazer as perguntas que a *Caixa* pede para simular o financiamento. 🏦\nResponda do jeito que souber — valores aproximados já servem.",
      "proximo": "fin_categoria_qual",
    },
    "fin_categoria_qual": {
      "tipo": "condicao",
      "variavel": "fin_categoria",
      "casos": {
        "": "fin_categoria",
      },
      "senao": "fin_valor_qual",
    },
    "fin_valor_qual": {
      "tipo": "condicao",
      "variavel": "fin_valor",
      "casos": {
        "": "fin_valor",
      },
      "senao": "fin_cidade_qual",
    },
    "fin_cidade_qual": {
      "tipo": "condicao",
      "variavel": "fin_cidade",
      "casos": {
        "": "fin_cidade",
      },
      "senao": "fin_renda",
    },
    "fin_categoria": {
      "tipo": "botoes",
      "texto": "O imóvel que você quer é:",
      "opcoes": [
        {
          "id": "novo",
          "titulo": "Novo / pronto",
        },
        {
          "id": "usado",
          "titulo": "Usado",
        },
        {
          "id": "planta",
          "titulo": "Na planta",
        },
      ],
      "salvar_em": "fin_categoria",
      "proximo": "fin_valor_qual",
    },
    "fin_valor": {
      "tipo": "pergunta",
      "texto": "Qual o *valor aproximado do imóvel*? (só números, ex.: 350000)",
      "salvar_em": "fin_valor",
      "validar": "numero",
      "proximo": "fin_cidade_qual",
    },
    "fin_cidade": {
      "tipo": "pergunta",
      "texto": "Em qual *cidade e estado* fica o imóvel? (ex.: Campo Grande/MS)",
      "salvar_em": "fin_cidade",
      "proximo": "fin_renda",
    },
    "fin_renda": {
      "tipo": "pergunta",
      "texto": "Qual a *renda bruta mensal da família*, somando todos que vão compor a renda? (só números, ex.: 6500)",
      "salvar_em": "fin_renda",
      "validar": "numero",
      "proximo": "fin_tipo_renda",
    },
    "fin_tipo_renda": {
      "tipo": "lista",
      "texto": "Como essa renda é recebida?",
      "botao": "Escolher",
      "opcoes": [
        {
          "id": "clt",
          "titulo": "Carteira assinada (CLT)",
        },
        {
          "id": "servidor",
          "titulo": "Servidor público",
        },
        {
          "id": "autonomo",
          "titulo": "Autônomo / informal",
        },
        {
          "id": "empresario",
          "titulo": "Empresário / MEI",
        },
        {
          "id": "aposentado",
          "titulo": "Aposentado / pensionista",
        },
        {
          "id": "misto",
          "titulo": "Mais de uma fonte",
        },
      ],
      "salvar_em": "fin_tipo_renda",
      "proximo": "fin_compor",
    },
    "fin_compor": {
      "tipo": "botoes",
      "texto": "Vai *compor renda* com mais alguém (cônjuge, pais, irmãos)?",
      "opcoes": [
        {
          "id": "sozinho",
          "titulo": "Só eu",
        },
        {
          "id": "mais1",
          "titulo": "Com mais 1 pessoa",
        },
        {
          "id": "mais2",
          "titulo": "Com 2 ou mais",
        },
      ],
      "salvar_em": "fin_compor",
      "proximo": "fin_nascimento",
    },
    "fin_nascimento": {
      "tipo": "pergunta",
      "texto":
        "Qual a *data de nascimento* do comprador mais velho? (ex.: 15/03/1988)\nA idade define o prazo máximo do financiamento.",
      "salvar_em": "fin_nascimento",
      "proximo": "fin_fgts",
    },
    "fin_fgts": {
      "tipo": "botoes",
      "texto": "Você (ou quem vai comprar junto) tem *3 anos ou mais de carteira assinada*, somando todos os empregos?",
      "opcoes": [
        {
          "id": "sim",
          "titulo": "Sim",
        },
        {
          "id": "nao",
          "titulo": "Não",
        },
        {
          "id": "nao_sei",
          "titulo": "Não sei",
        },
      ],
      "salvar_em": "fin_fgts",
      "proximo": {
        "sim": "fin_fgts_saldo",
        "nao": "fin_imovel_cidade",
        "nao_sei": "fin_imovel_cidade",
      },
    },
    "fin_fgts_saldo": {
      "tipo": "pergunta",
      "texto": "Quanto tem de *saldo no FGTS*, mais ou menos? (só números; se não souber, responda 0)",
      "salvar_em": "fin_fgts_saldo",
      "validar": "numero",
      "proximo": "fin_imovel_cidade",
    },
    "fin_imovel_cidade": {
      "tipo": "botoes",
      "texto": "Algum dos compradores *já tem imóvel* no nome, na cidade onde vai comprar?",
      "opcoes": [
        {
          "id": "sim",
          "titulo": "Sim",
        },
        {
          "id": "nao",
          "titulo": "Não",
        },
      ],
      "salvar_em": "fin_imovel_cidade",
      "proximo": "fin_beneficio",
    },
    "fin_beneficio": {
      "tipo": "botoes",
      "texto":
        "Algum dos compradores já teve *financiamento habitacional* ou recebeu *subsídio* (ex.: Minha Casa Minha Vida)?",
      "opcoes": [
        {
          "id": "sim",
          "titulo": "Sim",
        },
        {
          "id": "nao",
          "titulo": "Não",
        },
        {
          "id": "nao_sei",
          "titulo": "Não sei",
        },
      ],
      "salvar_em": "fin_beneficio",
      "proximo": "fin_entrada",
    },
    "fin_entrada": {
      "tipo": "pergunta",
      "texto": "Quanto você tem para dar de *entrada*, sem contar o FGTS? (só números; se nada, responda 0)",
      "salvar_em": "fin_entrada",
      "validar": "numero",
      "proximo": "fin_restricao",
    },
    "fin_restricao": {
      "tipo": "botoes",
      "texto": "Algum dos compradores tem *nome com restrição* (SPC/Serasa) no momento?",
      "opcoes": [
        {
          "id": "nao",
          "titulo": "Não",
        },
        {
          "id": "sim",
          "titulo": "Sim",
        },
        {
          "id": "nao_sei",
          "titulo": "Não sei",
        },
      ],
      "salvar_em": "fin_restricao",
      "proximo": "fin_conta_caixa",
    },
    "fin_conta_caixa": {
      "tipo": "botoes",
      "texto": "Você tem ou gostaria de ter *conta na Caixa*? (ter conta pode ajudar a reduzir a taxa de juros)",
      "opcoes": [
        {
          "id": "tem",
          "titulo": "Já tenho conta",
        },
        {
          "id": "quer",
          "titulo": "Quero abrir",
        },
        {
          "id": "nao",
          "titulo": "Não tenho interesse",
        },
      ],
      "salvar_em": "fin_conta_caixa",
      "proximo": "fin_nome",
    },
    "fin_nome": {
      "tipo": "pergunta",
      "texto": "Agora seus dados para a simulação. Qual o seu *nome completo*?",
      "salvar_em": "fin_nome",
      "proximo": "fin_cpf",
    },
    "fin_cpf": {
      "tipo": "pergunta",
      "texto": "Qual o seu *CPF*? (só números)\n🔒 Usado apenas para a simulação do seu financiamento.",
      "salvar_em": "fin_cpf",
      "validar": "cpf",
      "proximo": "fin_tel_qual",
    },
    "fin_tel_qual": {
      "tipo": "botoes",
      "texto": "Qual *telefone de contato* podemos usar?",
      "opcoes": [
        {
          "id": "este",
          "titulo": "Este WhatsApp",
        },
        {
          "id": "outro",
          "titulo": "Outro número",
        },
      ],
      "salvar_em": "fin_tel_opcao",
      "proximo": {
        "este": "fin_resumo",
        "outro": "fin_telefone",
      },
    },
    "fin_telefone": {
      "tipo": "pergunta",
      "texto": "Qual o número, com DDD? (ex.: 67 99999-9999)",
      "salvar_em": "fin_telefone",
      "validar": "telefone",
      "proximo": "fin_resumo",
    },
    "fin_resumo": {
      "tipo": "mensagem",
      "texto":
        "Prontinho! 🏦 Dados para a simulação:\n• Nome: {{fin_nome}}\n• Imóvel: {{tipo}} {{fin_categoria}} em {{regiao}} – {{fin_cidade}}\n• Valor: R$ {{fin_valor}}\n• Renda familiar: R$ {{fin_renda}} ({{fin_tipo_renda}}, {{fin_compor}})\n• Nascimento (mais velho): {{fin_nascimento}}\n• 3+ anos de FGTS: {{fin_fgts}} {{fin_fgts_saldo}}\n• Entrada: R$ {{fin_entrada}}\n• Já tem imóvel na cidade: {{fin_imovel_cidade}} · Já teve financiamento/subsídio: {{fin_beneficio}}\n• Conta na Caixa: {{fin_conta_caixa}}\n• Contato: {{fin_tel_opcao}} {{fin_telefone}}\n\nCom isso o corretor roda a simulação na Caixa e te passa parcela, prazo e se dá para usar o FGTS. 😉",
      "proximo": "lead",
    },
    "resumo_compra": {
      "tipo": "mensagem",
      "texto":
        "Perfeito! Anotei aqui:\n• {{tipo}} {{quartos}} em {{regiao}}\n• Faixa: {{faixa}}\n• Pagamento: {{pagamento}}",
      "proximo": "lead",
    },
    "faixa_aluguel": {
      "tipo": "lista",
      "texto": "Até quanto pretende pagar de aluguel por mês?",
      "botao": "Escolher faixa",
      "opcoes": [
        {
          "id": "ate1500",
          "titulo": "Até R$ 1.500",
        },
        {
          "id": "1500a3000",
          "titulo": "R$ 1.500 a 3.000",
        },
        {
          "id": "3000a5000",
          "titulo": "R$ 3.000 a 5.000",
        },
        {
          "id": "mais5000",
          "titulo": "Acima de R$ 5.000",
        },
      ],
      "salvar_em": "faixa",
      "proximo": "garantia",
    },
    "garantia": {
      "tipo": "lista",
      "texto": "Qual garantia você pretende usar no aluguel?",
      "botao": "Escolher garantia",
      "opcoes": [
        {
          "id": "fiador",
          "titulo": "Fiador",
        },
        {
          "id": "caucao",
          "titulo": "Caução (depósito)",
        },
        {
          "id": "seguro",
          "titulo": "Seguro-fiança",
        },
        {
          "id": "titulo",
          "titulo": "Título de capitalização",
        },
        {
          "id": "nao_sei",
          "titulo": "Ainda não sei",
        },
      ],
      "salvar_em": "garantia",
      "proximo": "mudanca",
    },
    "mudanca": {
      "tipo": "botoes",
      "texto": "Para quando é a mudança?",
      "opcoes": [
        {
          "id": "ja",
          "titulo": "Imediata",
        },
        {
          "id": "30d",
          "titulo": "Em até 30 dias",
        },
        {
          "id": "mais",
          "titulo": "Mais de 30 dias",
        },
      ],
      "salvar_em": "mudanca",
      "proximo": "resumo_aluguel",
    },
    "resumo_aluguel": {
      "tipo": "mensagem",
      "texto":
        "Perfeito! Anotei aqui:\n• {{tipo}} {{quartos}} para alugar em {{regiao}}\n• Aluguel: {{faixa}} por mês\n• Garantia: {{garantia}} · Mudança: {{mudanca}}",
      "proximo": "lead",
    },
    "cap_tipo": {
      "tipo": "lista",
      "texto": "Ótimo! Qual tipo de imóvel você quer anunciar?",
      "botao": "Escolher tipo",
      "opcoes": [
        {
          "id": "casa",
          "titulo": "Casa",
        },
        {
          "id": "apto",
          "titulo": "Apartamento",
        },
        {
          "id": "condominio",
          "titulo": "Casa em condomínio",
        },
        {
          "id": "terreno",
          "titulo": "Terreno",
        },
        {
          "id": "comercial",
          "titulo": "Comercial",
        },
        {
          "id": "rural",
          "titulo": "Chácara / Rural",
        },
      ],
      "salvar_em": "tipo",
      "proximo": "cap_finalidade",
    },
    "cap_finalidade": {
      "tipo": "botoes",
      "texto": "Você quer:",
      "opcoes": [
        {
          "id": "vender",
          "titulo": "Vender",
        },
        {
          "id": "alugar",
          "titulo": "Alugar",
        },
        {
          "id": "avaliar",
          "titulo": "Só avaliar",
        },
      ],
      "salvar_em": "cap_finalidade",
      "proximo": "cap_local",
    },
    "cap_local": {
      "tipo": "pergunta",
      "texto": "Em qual bairro e cidade ele fica?",
      "salvar_em": "regiao",
      "proximo": "cap_documentacao",
    },
    "cap_documentacao": {
      "tipo": "botoes",
      "texto": "A documentação está em dia (escritura/matrícula no seu nome)?",
      "opcoes": [
        {
          "id": "sim",
          "titulo": "Sim, tudo certo",
        },
        {
          "id": "parcial",
          "titulo": "Tem pendência",
        },
        {
          "id": "nao_sei",
          "titulo": "Não sei",
        },
      ],
      "salvar_em": "cap_documentacao",
      "proximo": "cap_valor",
    },
    "cap_valor": {
      "tipo": "pergunta",
      "texto": 'Tem um valor em mente? (se ainda não, responda "avaliar")',
      "salvar_em": "cap_valor",
      "proximo": "cap_msg",
    },
    "cap_msg": {
      "tipo": "mensagem",
      "texto":
        "Anotado: {{tipo}} em {{regiao}} para {{cap_finalidade}}, valor: {{cap_valor}}. Vamos agendar uma avaliação sem compromisso!",
      "proximo": "lead",
    },
    "lead": {
      "tipo": "acao",
      "acao": "criar_lead",
      "proximo": "transferir",
    },
    "transferir": {
      "tipo": "transferir",
      "texto":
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
      texto: "Olá{{nome_virgula}}! Aqui é o atendimento de {{empresa}}. ⚖️\nComo podemos ajudar?",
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
