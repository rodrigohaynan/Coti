// =====================================================================
// Abas Assistente e Agenda
// =====================================================================
import { ic } from "./icones.js";

const CONTATO = "https://wa.me/5567998782528?text=" + encodeURIComponent("Olá! Quero ativar a assistente do Cotidiana Atende na minha empresa.");
const DOCS = "https://github.com/rodrigohaynan/Coti/blob/main/docs/conector.md";
const MODELOS = {
  juridico: `ÁREAS QUE ATENDEMOS
Família, trabalhista e previdenciário.

QUEM ATENDE
Dra. Nome Sobrenome (OAB/MS 00.000): família.

CONSULTA
Presencial ou por vídeo, com duração de 1 hora. Valor: (escreva aqui ou apague esta linha).
Levar documento com foto e o que tiver sobre o caso.

ENDEREÇO E HORÁRIO
Rua, número, bairro, Campo Grande/MS. Segunda a sexta, das 8h às 18h.

NÃO ATENDEMOS
Criminal.`,
  geral: `O QUE VENDEMOS
Linhas de produtos ou serviços, com as principais marcas.

PARA QUEM
Empresas (CNPJ), como clínicas, condomínios e restaurantes.

COMO COMPRAR
Pedido mínimo, formas de pagamento e onde fazer o pedido (link).

ENTREGA
Cidades atendidas, prazo e frete.

ENDEREÇO E HORÁRIO
Rua, número, bairro. Segunda a sexta, das 8h às 18h.

NÃO FAZEMOS
O que os clientes costumam pedir e a empresa não oferece.`,
  imobiliario: `QUEM ATENDE
Nome, CRECI, cidades e bairros.

COMO FUNCIONA
Venda, aluguel, financiamento.

HORÁRIO DE VISITA
Dias e horários.`,
};
const FRASES = {
  juridico: { quem: "Advogado ou advogada que assume", exemplo: "Quero rever a pensão do meu filho", evento: "consulta", eventos: "Consultas" },
  geral: { quem: "Quem da equipe assume", exemplo: "Preciso de um orçamento para minha empresa", evento: "visita", eventos: "Visitas" },
  imobiliario: { quem: "Corretor que assume", exemplo: "Tem casa de 3 quartos no Tiradentes?", evento: "visita", eventos: "Visitas" },
};
const formatarChave = (f) => `(${f.slice(0, 2)}) 9${f.slice(2, 6)}-${f.slice(6)}`;

export function criarAssistente({ sb, st, el, avisar, modal, erroDaFuncao, segmento, papel, ehAdmin, abrirConversaDoContato, formatarFone, linha, secao, ponto, acaoDoTopo }) {
  const f = () => FRASES[segmento()] ?? FRASES.geral;
  let tela = null, dados = null, empresaLida = null;

  async function pedir(acao, corpo = {}, funcao = "robo-ia") {
    const { data, error } = await sb.functions.invoke(funcao, { body: { empresa_id: st.empresa.id, acao, ...corpo } });
    if (error) throw new Error(await erroDaFuncao(error));
    return data;
  }
  /** Botão que mostra que está trabalhando e conta o erro. */
  const botao = (rotulo, fazer, classe = "btn") =>
    el("button", {
      type: "button", class: classe, onclick: async (e) => {
        const b = e.currentTarget, antes = [...b.childNodes];
        b.disabled = true;
        b.replaceChildren("Aguarde…");
        try { await fazer(); } catch (x) { avisar(x.message, true); }
        if (b.isConnected) { b.disabled = false; b.replaceChildren(...antes); }
      },
    }, rotulo);
  const campo = (rotulo, entrada, dica) => el("div", { class: "campo" }, el("label", {}, rotulo), entrada, dica && el("span", { class: "dica" }, dica));
  const chave = (rotulo, ligada, mudar) =>
    el("label", { class: "chave" }, el("input", { type: "checkbox", role: "switch", "aria-label": rotulo ? null : "Ligar ou desligar", checked: ligada, disabled: !ehAdmin(), onchange: (e) => mudar(e.target.checked, e.target) }), rotulo ? el("span", {}, rotulo) : null);

  // -------------------------------------------------------------------
  async function pagina(cont) {
    const empresa = st.empresa.id;
    if (empresaLida !== empresa) dados = null;
    tela = null;
    const base = el("div", { class: "pagina" }, el("p", { class: "muted" }, "Carregando…"));
    if (!dados) cont.replaceChildren(base);
    else desenhar(cont);
    try { dados = await pedir("situacao"); } catch (e) { return cont.replaceChildren(el("div", { class: "pagina" }, el("p", { class: "nota erro" }, e.message))); }
    if (st.empresa.id !== empresa || st.aba !== "assistente" || tela) return;
    empresaLida = empresa;
    st.empresa.config = { ...(st.empresa.config ?? {}), ...(dados.ia ? { ia: dados.ia } : {}) };
    desenhar(cont);
  }

  const TELAS = {
    testar: ["Testar conversa", testar], jeito: ["Como ela atende", jeito], pessoas: ["Quem comanda", pessoas], agenda: ["Horários e agenda", agenda],
    sistema: ["Seu sistema", sistema], aprendeu: ["O que ela aprendeu", aprendeu], avisos: ["Avisos neste aparelho", avisos],
  };
  /** A aba começa por um menu curto; cada assunto abre em sua própria tela. */
  function desenhar(cont = document.getElementById("conteudo")) {
    const titulo = document.getElementById("titulo");
    if (!dados.liberada) return cont.replaceChildren(el("div", { class: "pagina" }, naoLiberada()));
    titulo.replaceChildren(tela ? TELAS[tela][0] : "Assistente");
    document.querySelector("#volta")?.remove();
    const corpo = el("div");
    cont.replaceChildren(el("div", { class: "pagina" }, corpo));
    if (!tela) return inicio(corpo);
    titulo.closest(".topo").prepend(el("button", { id: "volta", class: "icone-solto", style: "margin-left:-.6rem", "aria-label": "Voltar", onclick: () => { tela = null; desenhar(); } }, ic("voltar")));
    TELAS[tela][1](corpo).catch((e) => corpo.append(el("p", { class: "nota erro" }, e.message)));
  }
  const ir = (t) => () => { tela = t; desenhar(); };

  function naoLiberada() {
    return el("div", { class: "vazio" }, ic("assistente"),
      el("p", { style: "color:var(--tinta);font-size:1.1rem" }, "Uma assistente que conversa de verdade"),
      el("p", {}, `Entende texto, áudio e foto, tira dúvidas, marca ${f().evento} e chama você quando precisa.`),
      dados.operador
        ? botao("Ativar nesta empresa", async () => { await pedir("liberar"); avisar("Assistente ativada"); await pagina(document.getElementById("conteudo")); })
        : el("a", { class: "btn", href: CONTATO, target: "_blank", rel: "noopener" }, "Falar com a Cotidiana"));
  }

  const ia = () => dados.ia ?? {};
  async function salvar(mudancas) {
    const { ia: nova } = await pedir("salvar", { ia: { nome: "", corretor: "", conhecimento: "", ...ia(), ...mudancas } });
    dados.ia = nova;
    st.empresa.config = { ...(st.empresa.config ?? {}), ia: nova };
  }

  function inicio(corpo) {
    const hoje = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Campo_Grande" });
    const deHoje = (dados.uso ?? []).find((u) => u.dia === hoje)?.respostas ?? 0, limite = ia().limite_diario ?? 300;
    const nome = ia().nome || "Sua assistente", ligada = ia().ativo !== false, canal = st.canais.find((c) => c.ativo !== false);
    const nota = (t, tipo = "alerta") => el("p", { class: "nota " + tipo }, t);
    corpo.append(...[
      el("div", { class: "ela" },
        el("div", { class: "avatar" }, nome[0].toUpperCase()),
        el("div", { class: "cresce" }, el("h2", {}, nome), el("small", {}, ponto(ligada && canal ? "ok" : ""), !ligada ? "Desligada" : canal ? "Atendendo agora" : "Esperando um número")),
        chave("", ligada, async (v, alvo) => {
          try { await salvar({ ativo: v }); avisar(v ? `${nome} está atendendo` : `${nome} foi desligada`); desenhar(); } catch (e) { alvo.checked = !v; avisar(e.message, true); }
        })),
      !dados.chave && nota("A inteligência artificial está sem chave no servidor. O roteiro de botões está atendendo."),
      dados.chave_aceita === false && nota("A chave da inteligência artificial foi recusada. Fale com a Cotidiana.", "erro"),
      dados.numero?.ok === false && nota(`O WhatsApp recusou o acesso do número. Conecte de novo em Ajustes. ${dados.numero.motivo ?? ""}`, "erro"),
      deHoje >= limite * .8 && nota(`Ela já usou ${deHoje} das ${limite} respostas de hoje.`),
      linha({ icone: "chat", titulo: "Testar conversa", detalhe: "Fale com ela como se fosse um cliente", abrir: ir("testar") }),
      linha({ icone: "assistente", titulo: "Como ela atende", detalhe: ia().conhecimento ? "Nome e o que ela sabe" : `Falta contar sobre ${segmento() === "juridico" ? "o escritório" : "a empresa"}`, abrir: ir("jeito") }),
      ehAdmin() && linha({ icone: "celular", titulo: "Quem comanda", detalhe: "Números que ela obedece como secretária", abrir: ir("pessoas") }),
      linha({ icone: "agenda", titulo: "Horários e agenda", detalhe: `Quando pode marcar ${f().evento}`, abrir: ir("agenda") }),
      ehAdmin() && linha({ icone: "link", titulo: "Seu sistema", detalhe: "Ligar ao CRM ou sistema da empresa", abrir: ir("sistema") }),
      linha({ icone: "raio", titulo: "O que ela aprendeu", abrir: ir("aprendeu") }),
      linha({ icone: "sino", titulo: "Avisos neste aparelho", abrir: ir("avisos") }),
      el("p", { class: "rodape" }, `${deHoje} ${deHoje === 1 ? "resposta" : "respostas"} hoje.`),
    ].filter(Boolean));
  }

  // ------------------------------------------------------ Como ela atende
  async function jeito(corpo) {
    const e = {
      nome: el("input", { value: ia().nome ?? "", maxlength: 30, placeholder: "Ex.: Clara" }),
      corretor: el("input", { value: ia().corretor ?? "", maxlength: 60, placeholder: segmento() === "juridico" ? "Ex.: Dra. Marta Souza" : "Ex.: Marta Souza" }),
      conhecimento: el("textarea", { rows: 14, maxlength: 6000, placeholder: "Escreva como se explicasse a uma recepcionista no primeiro dia." }, ia().conhecimento ?? ""),
      limite_diario: el("input", { type: "number", min: 10, max: 2000, value: ia().limite_diario ?? 300 }),
    };
    for (const x of Object.values(e)) x.disabled = !ehAdmin();
    corpo.append(...[
      el("div", { class: "grade2" }, campo("Nome da assistente", e.nome), campo(f().quem, e.corretor)),
      campo(`O que ela sabe sobre ${segmento() === "juridico" ? "o escritório" : "a empresa"}`, e.conhecimento, "Ela só afirma o que estiver aqui ou no seu sistema. O resto, pergunta a você."),
      ehAdmin() && !ia().conhecimento && botao("Começar por um modelo", async () => { e.conhecimento.value ||= MODELOS[segmento()] ?? MODELOS.geral; e.conhecimento.focus(); }, "btn sec largo"),
      el("details", { class: "avancado" }, el("summary", {}, "Limite de uso"), campo("Respostas por dia", e.limite_diario, "Ao chegar nele, o roteiro de botões assume.")),
      ehAdmin() && el("div", { style: "margin-top:1rem" }, botao("Salvar", async () => {
        await salvar(Object.fromEntries(Object.entries(e).map(([k, x]) => [k, x.value])));
        avisar("Salvo. Já vale na próxima mensagem.");
      }, "btn largo")),
    ].filter(Boolean));
  }

  async function avisos(lugar) {
    lugar.append(el("p", { class: "explica" }, "Toca quando alguém precisa de você, mesmo com o painel fechado."));
    const pode = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    if (!pode) return lugar.append(el("p", {}, "No iPhone, primeiro use Compartilhar › Adicionar à Tela de Início e abra por lá."));
    const area = el("div", { class: "linha" });
    const mostrar = async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      const inscricao = await reg?.pushManager.getSubscription();
      area.replaceChildren(...(inscricao && Notification.permission === "granted"
        ? [el("span", { style: "flex-basis:100%" }, ponto("ok"), "Avisos ligados"),
          botao("Enviar um teste", async () => { const r = await pedir("aviso_testar"); avisar(r.enviados ? "Aviso enviado" : "Nenhum aparelho recebeu. Desligue e ligue de novo.", !r.enviados); }, "btn sec peq"),
          botao("Desligar", async () => { await pedir("aviso_desligar", { endpoint: inscricao.endpoint }); await inscricao.unsubscribe(); await mostrar(); }, "btn sec peq")]
        : [botao("Ligar avisos", async () => {
          if (await Notification.requestPermission() !== "granted") throw new Error("O navegador está bloqueando os avisos. Libere nas configurações do site.");
          const r = await navigator.serviceWorker.register("sw.js");
          await navigator.serviceWorker.ready;
          const cru = atob(dados.avisos_chave.replace(/-/g, "+").replace(/_/g, "/"));
          const nova = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(cru, (c) => c.charCodeAt(0)) });
          await pedir("aviso_ligar", { aparelho: nova.toJSON() });
          avisar("Avisos ligados");
          await mostrar();
        })]));
    };
    lugar.append(area);
    await mostrar();
  }

  // --------------------------------------------------------------- Testar
  async function testar(corpo) {
    const conversa = [], area = el("div", { class: "simulador", "aria-live": "polite" });
    const entrada = el("input", { placeholder: "Escreva como se fosse um cliente", "aria-label": "Mensagem" });
    const vazio = () => area.replaceChildren(el("div", { class: "separador" }, `Exemplo: “${f().exemplo}”`));
    let ocupada = false;
    const enviar = async () => {
      const texto = entrada.value.trim();
      if (!texto || ocupada) return;
      ocupada = true;
      entrada.value = "";
      conversa.push({ de: "cliente", texto });
      const espera = el("div", { class: "separador" }, "digitando…");
      area.append(el("div", { class: "bolha saida" }, texto), espera);
      area.scrollTop = area.scrollHeight;
      try {
        const r = await pedir("simular", { mensagens: conversa });
        espera.remove();
        for (const a of r.acoes) area.append(el("div", { class: "separador" }, a));
        for (const t of r.textos) { conversa.push({ de: "robo", texto: t }); area.append(el("div", { class: "bolha bot" }, t)); }
        if (r.transferir) area.append(el("div", { class: "separador" }, "Aqui a conversa passaria para você"));
      } catch (e) {
        espera.remove();
        conversa.pop();
        avisar(e.message, true);
      }
      ocupada = false;
      area.scrollTop = area.scrollHeight;
    };
    vazio();
    corpo.append(el("p", { class: "explica" }, "Ela responde de verdade, mas nada é enviado nem gravado."), el("div", {},
      area,
      el("form", { class: "linha", style: "flex-wrap:nowrap", onsubmit: (e) => { e.preventDefault(); enviar(); } }, entrada, el("button", { class: "btn icone", type: "submit", "aria-label": "Enviar" }, ic("enviar"))),
      el("button", { class: "btn perigo peq", style: "margin:.5rem 0 0 -.9rem;color:var(--suave)", onclick: () => { conversa.length = 0; vazio(); } }, "Recomeçar")));
  }

  // -------------------------------------------------------- Quem comanda
  async function pessoas(corpo) {
    if (!ehAdmin()) return corpo.append(el("p", { class: "explica" }, "Só o administrador vê quem comanda a assistente."));
    const { pessoas: lista } = await pedir("pessoas"), dono = papel() === "dono";
    const e = {
      nome: el("input", { placeholder: "Ex.: Marta Souza", maxlength: 60 }),
      telefone: el("input", { type: "tel", placeholder: "67 99999-0000" }),
      funcao: el("select", {}, el("option", { value: "negocio" }, "Negócio: clientes, agenda e recados"), el("option", { value: "pessoal" }, "Pessoal: compromissos, contas e listas")),
    };
    const novo = () => {
      const fechar = modal("Adicionar pessoa", el("div", {}, campo("Nome", e.nome), campo("Celular com DDD", e.telefone), campo("Função", e.funcao, "O que é pessoal só aparece para a própria pessoa."),
        botao("Adicionar", async () => {
          await pedir("pessoa_salvar", Object.fromEntries(Object.entries(e).map(([k, x]) => [k, x.value])));
          fechar();
          avisar("Pessoa adicionada");
          desenhar();
        }, "btn largo")));
    };
    corpo.append(...[
      el("p", { class: "explica" }, "Quando estes números escrevem ou mandam áudio, ela obedece como secretária em vez de atender."),
      ...lista.map((p) => el("div", { class: "item" },
        el("div", { class: "cresce" }, el("b", {}, p.nome || "Sem nome"), el("small", {}, `${formatarChave(p.fone)}, ${p.funcao === "pessoal" ? "pessoal" : "negócio"}`)),
        dono && botao("Tirar", async () => { if (!confirm(`Tirar ${p.nome || "este número"}? A assistente passa a tratá-lo como cliente.`)) return; await pedir("pessoa_apagar", { fone: p.fone }); desenhar(); }, "btn sec peq"))),
      dono ? el("div", { style: "margin-top:1.2rem" }, botao("Adicionar pessoa", async () => novo(), "btn largo")) : el("p", { class: "nota" }, "Só o dono da empresa pode mudar esta lista."),
      secao("O que dá para pedir",
        el("p", {}, "Negócio: ", segmento() === "imobiliario" ? "“Quem está esperando resposta?”, “Marca visita com o Danilo sábado às 9h”." : `“Quem está esperando resposta?”, “Confirma a ${f().evento} da Ana”, “Bloqueia sexta-feira”.`),
        el("p", {}, "Pessoal: “Dentista quinta às 15h”, “A fatura vence dia 10, 850 reais”, “Manda a lista de compras para eu marcar”.")),
    ].filter(Boolean));
  }

  // ------------------------------------------------------------ Horários
  async function agenda(corpo) {
    const h = await pedir("horarios");
    const e = {
      horarios: el("input", { value: h.horarios.join(", "), placeholder: "08:00, 09:00, 14:00" }),
      duracao: el("input", { type: "number", min: 15, max: 480, step: 15, value: h.duracao }),
    };
    let fds = h.fim_de_semana;
    for (const x of Object.values(e)) x.disabled = !ehAdmin();
    corpo.append(el("div", {},
      el("p", { class: "explica" }, `Ela só oferece estes horários para ${f().evento}, e você confirma cada um.`),
      campo("Horários de início", e.horarios, "Separe por vírgula."),
      campo("Duração, em minutos", e.duracao),
      chave("Atender no fim de semana", fds, (v) => { fds = v; }),
      el("div", { style: "height:.8rem" }),
      ehAdmin() && botao("Salvar horários", async () => {
        const horarios = e.horarios.value.split(/[,;\s]+/).filter(Boolean).map((x) => x.replace(/h$/i, ":00").replace(/h/i, ":").replace(/^(\d):/, "0$1:").replace(/^(\d{1,2})$/, (_, n) => n.padStart(2, "0") + ":00"));
        await pedir("horarios_salvar", { horarios, duracao: e.duracao.value, fim_de_semana: fds });
        avisar("Horários salvos");
        desenhar();
      }, "btn largo")));
    if (ehAdmin()) corpo.append(await google());
  }

  async function google() {
    const cartao = secao("Google Agenda");
    let s;
    try { s = await pedir("situacao", {}, "agenda-google"); } catch (e) { cartao.append(el("p", { class: "nota erro" }, e.message)); return cartao; }
    if (!s.email) { cartao.append(el("p", { class: "muted" }, "Ainda não disponível neste servidor.")); return cartao; }
    if (s.conta) {
      cartao.append(
        el("p", {}, ponto(s.conta.erro ? "erro" : "ok"), s.conta.calendario),
        s.conta.erro ? el("p", { class: "nota erro" }, s.conta.erro) : "",
        el("div", { class: "linha" },
          botao("Atualizar agora", async () => { const r = await pedir("sincronizar", {}, "agenda-google"); avisar(r.erro ?? "Agenda atualizada", !!r.erro); desenhar(); }, "btn sec peq"),
          botao("Desligar", async () => { if (confirm("Desligar o Google Agenda? O que já foi enviado continua lá.")) { await pedir("desconectar", {}, "agenda-google"); desenhar(); } }, "btn sec peq")));
      return cartao;
    }
    const email = el("input", { type: "email", placeholder: "voce@gmail.com" });
    cartao.append(
      el("p", { class: "muted" }, `${f().eventos}, lembretes e compromissos pessoais de todos os números cadastrados vão para esta agenda.`),
      el("p", {}, "1. Abra as ", el("a", { href: "https://calendar.google.com/calendar/u/0/r/settings", target: "_blank", rel: "noopener" }, "configurações do Google Agenda"), ", escolha a agenda e compartilhe com o e-mail abaixo, com permissão para ", el("b", {}, "fazer alterações nos eventos"), "."),
      el("div", { class: "segredo" }, s.email),
      campo("2. E-mail dono da agenda", email),
      botao("Ligar", async () => { const r = await pedir("conectar", { calendario: email.value }, "agenda-google"); avisar(r.erro ?? "Google Agenda ligado", !!r.erro); desenhar(); }, "btn largo"));
    return cartao;
  }

  // ------------------------------------------------------------- Sistema
  async function sistema(corpo) {
    if (!ehAdmin()) return corpo.append(el("p", { class: "explica" }, "Só o administrador vê a ligação com o sistema."));
    const { conector: c } = await pedir("conector"), dono = papel() === "dono";
    const exemplo = segmento() === "juridico" ? "abrir demanda e consultar andamento" : segmento() === "geral" ? "consultar produto, preço e pedido" : "consultar dados do seu sistema";
    const url = el("input", { type: "url", value: c?.url ?? "", placeholder: "https://sistema.suaempresa.com.br/atende", disabled: !dono });
    const testarLigacao = async () => {
      const r = await pedir("conector_testar").catch((e) => { setTimeout(desenhar, 50); throw e; });
      avisar(`Ligado a ${r.nome || "seu sistema"}`);
      desenhar();
    };
    const ligar = async (trocar_chave = false) => {
      const r = await pedir("conector_salvar", { url: url.value, trocar_chave });
      if (!r.segredo) return await testarLigacao();
      modal("Guarde esta chave no seu sistema", el("div", {},
        el("p", {}, "Ela aparece ", el("b", {}, "uma vez só"), " e prova ao seu sistema que o pedido veio daqui. Guarde como variável de ambiente ", el("code", {}, "ATENDE_CHAVE"), "."),
        el("div", { class: "segredo" }, r.segredo),
        botao("Copiar chave", async () => { await navigator.clipboard.writeText(r.segredo); avisar("Chave copiada"); }),
        el("p", { class: "muted" }, "Depois de guardar, feche e toque em Testar ligação.")), desenhar);
    };
    corpo.append(el("div", {},
      el("p", { class: "explica" }, `A assistente passa a ${exemplo}, na hora. Os dados continuam no seu sistema.`),
      c && el("p", {}, ponto(c.ativo ? "ok" : c.erro ? "erro" : "espera"), c.ativo ? `Ligado a ${c.nome || "seu sistema"}` : c.erro ? "Com problema" : "Falta testar"),
      c?.erro && el("p", { class: "nota erro" }, c.erro),
      campo("Endereço do conector", url),
      dono && el("div", { class: "linha" },
        c ? botao("Testar ligação", async () => url.value.trim() === c.url ? await testarLigacao() : await ligar()) : botao("Gerar chave", () => ligar()),
        c && botao("Trocar chave", async () => { if (confirm("Gerar outra chave? A atual para de funcionar na hora.")) await ligar(true); }, "btn sec"),
        c && botao("Desligar", async () => { if (confirm("Desligar o sistema? A assistente deixa de consultar.")) { await pedir("conector_apagar"); desenhar(); } }, "btn sec")),
      el("p", { class: "muted", style: "margin-bottom:0" }, "Para quem cuida do sistema: ", el("a", { href: DOCS, target: "_blank", rel: "noopener" }, "como criar o conector"), ".")));
    if (c?.ferramentas?.length) {
      corpo.append(secao("O que ela pode fazer lá", c.ferramentas.map((x) => linha({ titulo: x.nome.replace(/_/g, " ").replace(/^./, (l) => l.toUpperCase()), detalhe: `${x.descricao} ${x.grava ? "Registra no sistema" : "Só consulta"}${x.quem === "equipe" ? ", só para a equipe" : ""}.` }))));
    }
  }

  // ------------------------------------------------------ O que aprendeu
  async function aprendeu(corpo) {
    const { licoes, analises } = await pedir("aprendizados");
    if (!licoes.length && !analises.length) return corpo.append(el("div", { class: "vazio" }, ic("raio"), "Ela tira lições das conversas que terminam. As primeiras aparecem depois de alguns atendimentos."));
    corpo.append(...[
      licoes.length > 0 && el("p", { class: "explica" }, "Lições que ela tirou das conversas. Desligue a que não servir."),
      ...licoes.map((l) => el("div", { class: "item" }, el("div", { class: "cresce" }, l.texto),
        chave("", l.ativa, async (v, alvo) => { try { await pedir("aprendizado_mudar", { id: l.id, ativa: v }); avisar(v ? "Lição ligada" : "Lição desligada"); } catch (e) { alvo.checked = !v; avisar(e.message, true); } }))),
      analises.length > 0 && secao("Últimos atendimentos", analises.map((a) => linha({ titulo: a.resumo, detalhe: `Nota ${a.nota}${a.faltou?.length ? `. Faltou: ${a.faltou.join(" ")}` : ""}`, abrir: a.contato_id ? () => abrirConversaDoContato(a.contato_id) : null }))),
    ].filter(Boolean));
  }

  // ================================================================ Agenda
  async function paginaAgenda(cont) {
    const base = el("div", { class: "pagina" });
    cont.replaceChildren(base);
    acaoDoTopo(`Nova ${f().evento}`, formulario);
    const hoje = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Campo_Grande" });
    const { data, error } = await sb.from("crm_visitas").select("id, data, hora, duracao, status, crm_clientes(nome, telefone, contato_id)")
      .eq("empresa_id", st.empresa.id).gte("data", hoje).neq("status", "Cancelada").order("data").order("hora").limit(200);
    if (st.aba !== "agenda") return;
    if (error) return base.append(el("p", { class: "nota erro" }, "Não consegui abrir a agenda."));
    if (!data.length) return base.append(el("div", { class: "vazio" }, ic("agenda"), `Nenhuma ${f().evento} marcada. As que a assistente reservar aparecem aqui para você confirmar.`));
    const abrir = (v) => {
      const x = v.crm_clientes;
      const mudar = async (status, msg) => {
        const { error: e } = await sb.from("crm_visitas").update({ status }).eq("id", v.id);
        if (e) return avisar("Não consegui salvar.", true);
        fechar();
        avisar(msg);
        paginaAgenda(cont);
      };
      const fechar = modal(x?.nome ?? "Cliente", el("div", {},
        el("dl", { class: "ficha" }, [["Quando", `${porExtenso(v.data)}, às ${v.hora.slice(0, 5)}`], ["Duração", `${v.duracao} minutos`], ["Telefone", x?.telefone], ["Situação", v.status]].filter(([, y]) => y).map(([k, y]) => el("div", {}, el("dt", {}, k), el("dd", {}, y)))),
        el("div", { style: "display:grid;gap:.5rem" }, ...[
          v.status === "A confirmar" && el("button", { class: "btn largo", onclick: () => mudar("Confirmada", "Confirmada. Avise a pessoa pela conversa.") }, "Confirmar"),
          x?.contato_id && el("button", { class: "btn sec largo", onclick: () => { fechar(); abrirConversaDoContato(x.contato_id); } }, "Abrir conversa"),
          v.status !== "Realizada" && el("button", { class: "btn perigo largo", onclick: () => confirm(`Cancelar a ${f().evento} de ${x?.nome ?? "cliente"}?`) && mudar("Cancelada", "Cancelada. Avise a pessoa pela conversa.") }, `Cancelar ${f().evento}`),
        ].filter(Boolean))));
    };
    for (const dia of [...new Set(data.map((v) => v.data))]) {
      base.append(secao((dia === hoje ? "Hoje, " : "") + porExtenso(dia), data.filter((v) => v.data === dia).map((v) =>
        el("button", { class: "item", onclick: () => abrir(v) }, el("span", { class: "hora" }, v.hora.slice(0, 5)),
          el("span", { class: "cresce" }, el("b", {}, v.crm_clientes?.nome ?? "Cliente"), v.status !== "Confirmada" ? el("small", {}, ponto(v.status === "A confirmar" ? "espera" : ""), v.status) : null), ic("seta")))));
    }
  }
  const porExtenso = (d) => new Date(d + "T12:00:00").toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });

  async function formulario() {
    const { data: clientes } = await sb.from("crm_clientes").select("id, nome, telefone").eq("empresa_id", st.empresa.id).order("nome").limit(1000);
    const e = {
      nome: el("input", { list: "clientes", required: true, placeholder: "Nome do cliente", autocomplete: "off" }),
      data: el("input", { type: "date", required: true }), hora: el("input", { type: "time", required: true }), duracao: el("input", { type: "number", min: 15, max: 480, step: 15, value: 60 }),
    };
    const rotulo = (c) => c.telefone ? `${c.nome}, ${c.telefone}` : c.nome;
    const fechar = modal(`Nova ${f().evento}`, el("form", {
      onsubmit: async (ev) => {
        ev.preventDefault();
        const texto = e.nome.value.trim();
        let id = clientes?.find((c) => rotulo(c) === texto || c.nome === texto)?.id;
        if (!id) {
          const { data, error } = await sb.from("crm_clientes").insert({ empresa_id: st.empresa.id, nome: texto.slice(0, 100), dados: {} }).select("id").single();
          if (error) return avisar("Não consegui criar o cliente.", true);
          id = data.id;
        }
        const { error } = await sb.from("crm_visitas").insert({ empresa_id: st.empresa.id, cliente_id: id, data: e.data.value, hora: e.hora.value, duracao: Number(e.duracao.value) || 60, status: "Confirmada" });
        if (error) return avisar("Não consegui marcar.", true);
        fechar();
        avisar("Marcado");
        paginaAgenda(document.getElementById("conteudo"));
      },
    }, campo("Cliente", e.nome, "Escolha da lista ou escreva um nome novo."), el("datalist", { id: "clientes" }, (clientes ?? []).map((c) => el("option", { value: rotulo(c) }))),
    el("div", { class: "grade2" }, campo("Dia", e.data), campo("Hora", e.hora)), campo("Duração, em minutos", e.duracao), el("button", { class: "btn largo", type: "submit" }, "Marcar")));
  }

  return { pagina, paginaAgenda };
}
