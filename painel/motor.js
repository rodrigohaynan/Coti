// supabase/functions/_shared/motor.ts
var LIMITE_PASSOS_AUTOMATICOS = 25;
function normalizar(s) {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
}
function interpolar(texto, vars) {
  return texto.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, chave) => vars[chave] ?? "");
}
var COMANDOS_HUMANO = /* @__PURE__ */ new Set([
  "atendente",
  "humano",
  "falar com atendente",
  "falar com humano",
  "pessoa",
  "corretor",
  "advogado",
  "advogada"
]);
var COMANDOS_MENU = /* @__PURE__ */ new Set([
  "menu",
  "inicio",
  "reiniciar",
  "voltar ao inicio",
  "comecar de novo"
]);
function comandoGlobal(texto) {
  if (!texto) return null;
  const n = normalizar(texto);
  if (COMANDOS_HUMANO.has(n)) return "humano";
  if (COMANDOS_MENU.has(n)) return "menu";
  return null;
}
function casarOpcao(opcoes, entrada) {
  if (entrada.id_opcao) {
    const porId = opcoes.find((o) => o.id === entrada.id_opcao);
    if (porId) return porId;
  }
  const t = entrada.texto ? normalizar(entrada.texto) : "";
  if (!t) return void 0;
  if (/^\d+$/.test(t)) return opcoes[Number(t) - 1];
  const exata = opcoes.find((o) => normalizar(o.titulo) === t || normalizar(o.id) === t);
  if (exata) return exata;
  const contem = (palavra) => palavra.length >= 3 && ` ${t} `.includes(` ${palavra} `);
  const criterios = [
    (o) => contem(normalizar(o.titulo)),
    (o) => contem(normalizar(o.id)),
    (o) => contem(normalizar(o.titulo).split(" ")[0])
  ];
  for (const criterio of criterios) {
    const achadas = opcoes.filter(criterio);
    if (achadas.length === 1) return achadas[0];
    if (achadas.length > 1) return void 0;
  }
  return void 0;
}
function validar(valor, regra) {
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
function cpfValido(valor) {
  const d = valor.replace(/\D/g, "");
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (n) => {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += Number(d[i]) * (n + 1 - i);
    const r = soma * 10 % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}
function detectarCodigoImovel(texto) {
  if (!texto) return null;
  const n = texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const m = n.match(/\b(?:cod(?:igo)?|ref(?:erencia)?|imovel)\s*[.:#º°nº]*\s*([a-z]{0,3}-?\d{1,6})\b/);
  return m ? m[1].toUpperCase() : null;
}
function destino(passo, idOpcao) {
  if (!("proximo" in passo) || !passo.proximo) return void 0;
  if (typeof passo.proximo === "string") return passo.proximo;
  return idOpcao ? passo.proximo[idOpcao] : void 0;
}
function perguntar(passo, vars) {
  if (passo.tipo === "botoes") {
    return {
      tipo: "botoes",
      texto: interpolar(passo.texto, vars),
      opcoes: passo.opcoes
    };
  }
  if (passo.tipo === "lista") {
    return {
      tipo: "lista",
      texto: interpolar(passo.texto, vars),
      botao: passo.botao ?? "Ver op\xE7\xF5es",
      opcoes: passo.opcoes
    };
  }
  return {
    tipo: "texto",
    texto: interpolar(passo.texto, vars)
  };
}
function correr(fluxo, nomePasso, vars, r) {
  let atual = nomePasso;
  for (let i = 0; i < LIMITE_PASSOS_AUTOMATICOS; i++) {
    if (!atual) {
      r.efeitos.push({
        tipo: "transferir"
      });
      r.finalizado = true;
      r.estado = {
        vars
      };
      return;
    }
    const passo = fluxo.passos[atual];
    if (!passo) throw new Error(`Passo "${atual}" n\xE3o existe no fluxo`);
    switch (passo.tipo) {
      case "mensagem":
        r.saidas.push({
          tipo: "texto",
          texto: interpolar(passo.texto, vars)
        });
        atual = passo.proximo;
        break;
      case "pergunta":
      case "botoes":
      case "lista":
        r.saidas.push(perguntar(passo, vars));
        r.estado = {
          passo: atual,
          vars,
          tentativas: 0
        };
        return;
      case "condicao": {
        const valor = vars[passo.variavel] ?? "";
        atual = passo.casos[valor] ?? passo.senao;
        break;
      }
      case "acao":
        if (passo.acao === "criar_lead") r.efeitos.push({
          tipo: "criar_lead",
          dados: {
            ...vars
          }
        });
        else if (passo.valor) r.efeitos.push({
          tipo: "etiquetar",
          valor: interpolar(passo.valor, vars)
        });
        atual = passo.proximo;
        break;
      case "transferir":
        if (passo.texto) r.saidas.push({
          tipo: "texto",
          texto: interpolar(passo.texto, vars)
        });
        r.efeitos.push({
          tipo: "transferir"
        });
        r.finalizado = true;
        r.estado = {
          vars
        };
        return;
      case "fim":
        if (passo.texto) r.saidas.push({
          tipo: "texto",
          texto: interpolar(passo.texto, vars)
        });
        r.efeitos.push({
          tipo: "encerrar"
        });
        r.finalizado = true;
        r.estado = {
          vars
        };
        return;
    }
  }
  throw new Error("Fluxo em la\xE7o: passos autom\xE1ticos demais sem pausa");
}
function iniciar(fluxo, vars = {}) {
  const r = {
    saidas: [],
    efeitos: [],
    estado: {
      vars
    },
    finalizado: false
  };
  correr(fluxo, fluxo.inicio, {
    ...vars
  }, r);
  return r;
}
function responder(fluxo, estado, entrada) {
  const vars = {
    ...estado.vars
  };
  const r = {
    saidas: [],
    efeitos: [],
    estado: {
      ...estado,
      vars
    },
    finalizado: false
  };
  const cmd = comandoGlobal(entrada.texto);
  if (cmd === "humano") {
    r.saidas.push({
      tipo: "texto",
      texto: "Certo! J\xE1 vou chamar algu\xE9m da equipe para falar com voc\xEA. \u{1F642}"
    });
    r.efeitos.push({
      tipo: "transferir"
    });
    r.finalizado = true;
    r.estado = {
      vars
    };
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
  let idEscolhido;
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
    aceito = true;
  }
  if (!aceito) {
    const tentativas = (estado.tentativas ?? 0) + 1;
    const max = fluxo.max_tentativas ?? 2;
    if (tentativas > max) {
      r.saidas.push({
        tipo: "texto",
        texto: "Vou te passar para algu\xE9m da equipe, que j\xE1 continua o atendimento. \u{1F642}"
      });
      r.efeitos.push({
        tipo: "transferir"
      });
      r.finalizado = true;
      r.estado = {
        vars
      };
      return r;
    }
    r.saidas.push({
      tipo: "texto",
      texto: fluxo.texto_invalido ?? "N\xE3o entendi \u{1F914} Escolha uma das op\xE7\xF5es abaixo (ou digite *atendente* para falar com uma pessoa)."
    });
    r.saidas.push(perguntar(passo, vars));
    r.estado = {
      passo: estado.passo,
      vars,
      tentativas
    };
    return r;
  }
  correr(fluxo, destino(passo, idEscolhido), vars, r);
  return r;
}
function validarFluxo(fluxo) {
  const erros = [];
  if (!fluxo || typeof fluxo !== "object") return [
    "Fluxo inv\xE1lido"
  ];
  if (!fluxo.passos || !fluxo.passos[fluxo.inicio]) erros.push(`Passo inicial "${fluxo.inicio}" n\xE3o existe`);
  const existe = (n) => !n || !!fluxo.passos?.[n];
  for (const [nome, p] of Object.entries(fluxo.passos ?? {})) {
    if (p.tipo === "botoes") {
      if (p.opcoes.length < 1 || p.opcoes.length > 3) erros.push(`${nome}: bot\xF5es precisam de 1 a 3 op\xE7\xF5es`);
      p.opcoes.forEach((o) => o.titulo.length > 20 && erros.push(`${nome}: bot\xE3o "${o.titulo}" passa de 20 caracteres`));
    }
    if (p.tipo === "lista") {
      if (p.opcoes.length < 1 || p.opcoes.length > 10) erros.push(`${nome}: lista precisa de 1 a 10 op\xE7\xF5es`);
      p.opcoes.forEach((o) => o.titulo.length > 24 && erros.push(`${nome}: item "${o.titulo}" passa de 24 caracteres`));
      if ((p.botao ?? "Ver op\xE7\xF5es").length > 20) erros.push(`${nome}: r\xF3tulo do bot\xE3o da lista passa de 20 caracteres`);
    }
    if ("proximo" in p && p.proximo) {
      const alvos = typeof p.proximo === "string" ? [
        p.proximo
      ] : Object.values(p.proximo);
      alvos.forEach((a) => !existe(a) && erros.push(`${nome}: aponta para "${a}", que n\xE3o existe`));
    }
    if (p.tipo === "condicao") {
      [
        ...Object.values(p.casos),
        p.senao
      ].forEach((a) => !existe(a) && erros.push(`${nome}: aponta para "${a}", que n\xE3o existe`));
    }
  }
  return erros;
}
export {
  casarOpcao,
  comandoGlobal,
  cpfValido,
  detectarCodigoImovel,
  iniciar,
  interpolar,
  normalizar,
  responder,
  validar,
  validarFluxo
};
