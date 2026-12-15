// =====================================================================
// Motor de fluxos do robô — código puro (sem banco, sem rede), para
// poder ser testado isoladamente e reaproveitado em qualquer canal.
// =====================================================================

export interface Opcao {
  id: string;
  titulo: string; // botão: até 20 caracteres | lista: até 24
  descricao?: string; // só para listas (até 72)
}

interface PassoBase {
  texto?: string;
}

export type Passo =
  | (PassoBase & { tipo: "mensagem"; texto: string; proximo?: string })
  | (PassoBase & {
    tipo: "pergunta";
    texto: string;
    salvar_em: string;
    validar?: "texto" | "numero" | "email" | "telefone" | "cpf";
    proximo?: string;
  })
  | (PassoBase & {
    tipo: "botoes" | "lista";
    texto: string;
    botao?: string; // rótulo do botão que abre a lista
    opcoes: Opcao[];
    salvar_em?: string;
    // um destino para todas as opções, ou um mapa id -> destino
    proximo?: string | Record<string, string>;
  })
  | {
    tipo: "condicao";
    variavel: string;
    casos: Record<string, string>;
    senao?: string;
  }
  | { tipo: "acao"; acao: "criar_lead" | "etiquetar"; valor?: string; proximo?: string }
  | (PassoBase & { tipo: "transferir" })
  | (PassoBase & { tipo: "fim" });

export interface Fluxo {
  inicio: string;
  passos: Record<string, Passo>;
  // texto enviado quando a resposta não bate com nenhuma opção
  texto_invalido?: string;
  // tentativas antes de transferir para um humano
  max_tentativas?: number;
}

export interface Estado {
  passo?: string; // passo aguardando resposta
  vars: Record<string, string>;
  tentativas?: number;
}

export type Saida =
  | { tipo: "texto"; texto: string }
  | { tipo: "botoes"; texto: string; opcoes: Opcao[] }
  | { tipo: "lista"; texto: string; botao: string; opcoes: Opcao[] };

export type Efeito =
  | { tipo: "criar_lead"; dados: Record<string, string> }
  | { tipo: "etiquetar"; valor: string }
  | { tipo: "transferir" }
  | { tipo: "encerrar" };

export interface Resultado {
  saidas: Saida[];
  efeitos: Efeito[];
  estado: Estado;
  // true quando o robô terminou (transferiu ou encerrou)
  finalizado: boolean;
}

/** O que chegou do contato, já normalizado pelo canal. */
export interface Entrada {
  texto?: string;
  id_opcao?: string; // id do botão/linha da lista clicado
}

const LIMITE_PASSOS_AUTOMATICOS = 25;

// ---------------------------------------------------------------------
// Utilidades de texto
// ---------------------------------------------------------------------
export function normalizar(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function interpolar(texto: string, vars: Record<string, string>): string {
  return texto.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, chave: string) => vars[chave] ?? "");
}

const COMANDOS_HUMANO = new Set([
  "atendente", "humano", "falar com atendente", "falar com humano", "pessoa", "corretor",
  "advogado", "advogada",
]);
const COMANDOS_MENU = new Set(["menu", "inicio", "reiniciar", "voltar ao inicio", "comecar de novo"]);

export function comandoGlobal(texto: string | undefined): "humano" | "menu" | null {
  if (!texto) return null;
  const n = normalizar(texto);
  if (COMANDOS_HUMANO.has(n)) return "humano";
  if (COMANDOS_MENU.has(n)) return "menu";
  return null;
}

/** Encontra a opção escolhida: pelo id (clique), número ("2") ou texto. */
export function casarOpcao(opcoes: Opcao[], entrada: Entrada): Opcao | undefined {
  if (entrada.id_opcao) {
    const porId = opcoes.find((o) => o.id === entrada.id_opcao);
    if (porId) return porId;
  }
  const t = entrada.texto ? normalizar(entrada.texto) : "";
  if (!t) return undefined;
  if (/^\d+$/.test(t)) return opcoes[Number(t) - 1];
  const exata = opcoes.find((o) => normalizar(o.titulo) === t || normalizar(o.id) === t);
  if (exata) return exata;

  // Frases livres: "quero alugar" casa com "Alugar imóvel". Só aceita
  // quando exatamente uma opção bate, para não escolher errado.
  const contem = (palavra: string) => palavra.length >= 3 && ` ${t} `.includes(` ${palavra} `);
  const criterios: ((o: Opcao) => boolean)[] = [
    (o) => contem(normalizar(o.titulo)),
    (o) => contem(normalizar(o.id)),
    (o) => contem(normalizar(o.titulo).split(" ")[0]),
  ];
  for (const criterio of criterios) {
    const achadas = opcoes.filter(criterio);
    if (achadas.length === 1) return achadas[0];
    if (achadas.length > 1) return undefined;
  }
  return undefined;
}

export function validar(valor: string, regra?: string): boolean {
  const v = valor.trim();
  if (!v) return false;
  switch (regra) {
    case "numero":
      return /^[\d.,\s]+$/.test(v) && /\d/.test(v);
    case "email":
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
    case "telefone":
      return v.replace(/\D/g, "").length >= 10;
    case "cpf":
      return cpfValido(v);
    default:
      return true;
  }
}

/** CPF com 11 dígitos e dígitos verificadores corretos. */
export function cpfValido(valor: string): boolean {
  const d = valor.replace(/\D/g, "");
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (n: number) => {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += Number(d[i]) * (n + 1 - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

/** Detecta pedidos como "cód. 123", "ref 45", "imóvel #78". */
export function detectarCodigoImovel(texto: string | undefined): string | null {
  if (!texto) return null;
  const n = texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const m = n.match(/\b(?:cod(?:igo)?|ref(?:erencia)?|imovel)\s*[.:#º°nº]*\s*([a-z]{0,3}-?\d{1,6})\b/);
  return m ? m[1].toUpperCase() : null;
}

// ---------------------------------------------------------------------
// Execução
// ---------------------------------------------------------------------
function destino(passo: Passo, idOpcao?: string): string | undefined {
  if (!("proximo" in passo) || !passo.proximo) return undefined;
  if (typeof passo.proximo === "string") return passo.proximo;
  return idOpcao ? passo.proximo[idOpcao] : undefined;
}

function perguntar(passo: Passo, vars: Record<string, string>): Saida {
  if (passo.tipo === "botoes") {
    return { tipo: "botoes", texto: interpolar(passo.texto, vars), opcoes: passo.opcoes };
  }
  if (passo.tipo === "lista") {
    return {
      tipo: "lista",
      texto: interpolar(passo.texto, vars),
      botao: passo.botao ?? "Ver opções",
      opcoes: passo.opcoes,
    };
  }
  return { tipo: "texto", texto: interpolar((passo as { texto: string }).texto, vars) };
}

/**
 * Avança o fluxo a partir de `nomePasso` até precisar de uma resposta
 * do contato (ou terminar).
 */
function correr(
  fluxo: Fluxo,
  nomePasso: string | undefined,
  vars: Record<string, string>,
  r: Resultado,
): void {
  let atual = nomePasso;
  for (let i = 0; i < LIMITE_PASSOS_AUTOMATICOS; i++) {
    if (!atual) {
      // fluxo acabou sem um passo final explícito: entrega para humano
      r.efeitos.push({ tipo: "transferir" });
      r.finalizado = true;
      r.estado = { vars };
      return;
    }
    const passo = fluxo.passos[atual];
    if (!passo) throw new Error(`Passo "${atual}" não existe no fluxo`);

    switch (passo.tipo) {
      case "mensagem":
        r.saidas.push({ tipo: "texto", texto: interpolar(passo.texto, vars) });
        atual = passo.proximo;
        break;
      case "pergunta":
      case "botoes":
      case "lista":
        r.saidas.push(perguntar(passo, vars));
        r.estado = { passo: atual, vars, tentativas: 0 };
        return;
      case "condicao": {
        const valor = vars[passo.variavel] ?? "";
        atual = passo.casos[valor] ?? passo.senao;
        break;
      }
      case "acao":
        if (passo.acao === "criar_lead") r.efeitos.push({ tipo: "criar_lead", dados: { ...vars } });
        else if (passo.valor) r.efeitos.push({ tipo: "etiquetar", valor: interpolar(passo.valor, vars) });
        atual = passo.proximo;
        break;
      case "transferir":
        if (passo.texto) r.saidas.push({ tipo: "texto", texto: interpolar(passo.texto, vars) });
        r.efeitos.push({ tipo: "transferir" });
        r.finalizado = true;
        r.estado = { vars };
        return;
      case "fim":
        if (passo.texto) r.saidas.push({ tipo: "texto", texto: interpolar(passo.texto, vars) });
        r.efeitos.push({ tipo: "encerrar" });
        r.finalizado = true;
        r.estado = { vars };
        return;
    }
  }
  throw new Error("Fluxo em laço: passos automáticos demais sem pausa");
}

/** Começa o fluxo do zero. `vars` iniciais costumam trazer o nome do contato. */
export function iniciar(fluxo: Fluxo, vars: Record<string, string> = {}): Resultado {
  const r: Resultado = { saidas: [], efeitos: [], estado: { vars }, finalizado: false };
  correr(fluxo, fluxo.inicio, { ...vars }, r);
  return r;
}

/** Processa uma resposta do contato no passo em que o fluxo parou. */
export function responder(fluxo: Fluxo, estado: Estado, entrada: Entrada): Resultado {
  const vars = { ...estado.vars };
  const r: Resultado = { saidas: [], efeitos: [], estado: { ...estado, vars }, finalizado: false };

  const cmd = comandoGlobal(entrada.texto);
  if (cmd === "humano") {
    r.saidas.push({ tipo: "texto", texto: "Certo! Já vou chamar alguém da equipe para falar com você. 🙂" });
    r.efeitos.push({ tipo: "transferir" });
    r.finalizado = true;
    r.estado = { vars };
    return r;
  }
  if (cmd === "menu" || !estado.passo) {
    correr(fluxo, fluxo.inicio, vars, r);
    return r;
  }

  const passo = fluxo.passos[estado.passo];
  if (!passo) {
    correr(fluxo, fluxo.inicio, vars, r);
    return r;
  }

  let aceito = false;
  let idEscolhido: string | undefined;

  if (passo.tipo === "pergunta") {
    const valor = entrada.texto ?? "";
    if (validar(valor, passo.validar)) {
      vars[passo.salvar_em] = valor.trim();
      aceito = true;
    }
  } else if (passo.tipo === "botoes" || passo.tipo === "lista") {
    const op = casarOpcao(passo.opcoes, entrada);
    if (op) {
      if (passo.salvar_em) vars[passo.salvar_em] = op.titulo;
      idEscolhido = op.id;
      aceito = true;
    }
  } else {
    // passo que não espera resposta: apenas continua
    aceito = true;
  }

  if (!aceito) {
    const tentativas = (estado.tentativas ?? 0) + 1;
    const max = fluxo.max_tentativas ?? 2;
    if (tentativas > max) {
      r.saidas.push({
        tipo: "texto",
        texto: "Vou te passar para alguém da equipe, que já continua o atendimento. 🙂",
      });
      r.efeitos.push({ tipo: "transferir" });
      r.finalizado = true;
      r.estado = { vars };
      return r;
    }
    r.saidas.push({
      tipo: "texto",
      texto: fluxo.texto_invalido ??
        "Não entendi 🤔 Escolha uma das opções abaixo (ou digite *atendente* para falar com uma pessoa).",
    });
    r.saidas.push(perguntar(passo, vars));
    r.estado = { passo: estado.passo, vars, tentativas };
    return r;
  }

  correr(fluxo, destino(passo, idEscolhido), vars, r);
  return r;
}

/** Validação estrutural, usada ao salvar um fluxo pelo painel. */
export function validarFluxo(fluxo: Fluxo): string[] {
  const erros: string[] = [];
  if (!fluxo || typeof fluxo !== "object") return ["Fluxo inválido"];
  if (!fluxo.passos || !fluxo.passos[fluxo.inicio]) erros.push(`Passo inicial "${fluxo.inicio}" não existe`);
  const existe = (n?: string) => !n || !!fluxo.passos?.[n];
  for (const [nome, p] of Object.entries(fluxo.passos ?? {})) {
    if (p.tipo === "botoes") {
      if (p.opcoes.length < 1 || p.opcoes.length > 3) erros.push(`${nome}: botões precisam de 1 a 3 opções`);
      p.opcoes.forEach((o) => o.titulo.length > 20 && erros.push(`${nome}: botão "${o.titulo}" passa de 20 caracteres`));
    }
    if (p.tipo === "lista") {
      if (p.opcoes.length < 1 || p.opcoes.length > 10) erros.push(`${nome}: lista precisa de 1 a 10 opções`);
      p.opcoes.forEach((o) => o.titulo.length > 24 && erros.push(`${nome}: item "${o.titulo}" passa de 24 caracteres`));
      if ((p.botao ?? "Ver opções").length > 20) erros.push(`${nome}: rótulo do botão da lista passa de 20 caracteres`);
    }
    if ("proximo" in p && p.proximo) {
      const alvos = typeof p.proximo === "string" ? [p.proximo] : Object.values(p.proximo);
      alvos.forEach((a) => !existe(a) && erros.push(`${nome}: aponta para "${a}", que não existe`));
    }
    if (p.tipo === "condicao") {
      [...Object.values(p.casos), p.senao].forEach((a) => !existe(a) && erros.push(`${nome}: aponta para "${a}", que não existe`));
    }
  }
  return erros;
}
