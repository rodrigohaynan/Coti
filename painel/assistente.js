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

export function criarAssistente({ sb, st, el, avisar, modal, erroDaFuncao, segmento, papel, ehAdmin, abrirConversaDoContato, formatarFone }) {
  const f = () => FRASES[segmento()] ?? FRASES.geral;
  let secao = "geral", dados = null, empresaLida = null;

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
    if (empresaLida !== empresa) { dados = null; secao = "geral"; }
    const base = el("div", { class: "pagina" }, el("h2", { class: "estreita" }, "Assistente"));
    cont.replaceChildren(base);
    if (!dados) base.append(el("p", { class: "muted estreita" }, "Carregando…"));
    try { dados = await pedir("situacao"); } catch (e) { return base.lastChild.replaceWith(el("p", { class: "nota erro estreita" }, e.message)); }
    if (st.empresa.id !== empresa || st.aba !== "assistente") return;
    empresaLida = empresa;
    st.empresa.config = { ...(st.empresa.config ?? {}), ...(dados.ia ? { ia: dados.ia } : {}) };
    desenhar(cont);
  }

  function desenhar(cont = document.getElementById("conteudo")) {
    const base = el("div", { class: "pagina" }, el("h2", { class: "estreita" }, "Assistente"));
    cont.replaceChildren(base);
    if (!dados.liberada) return base.append(naoLiberada());
    const secoes = [["geral", "Geral"], ["testar", "Testar"], ["pessoas", "Quem comanda"], ["agenda", "Horários"], ["sistema", "Seu sistema"], ["aprendeu", "O que aprendeu"]];
    const corpo = el("div", { class: "estreita" });
    base.append(
      el("div", { class: "filtros solto estreita", role: "tablist" }, secoes.map(([id, r]) =>
        el("button", { role: "tab", "aria-selected": String(secao === id), class: secao === id ? "ativo" : "", onclick: () => { secao = id; desenhar(); } }, r))),
      corpo);
    base.querySelector("[role=tab].ativo").scrollIntoView({ inline: "center", block: "nearest" });
    ({ geral, testar, pessoas, agenda, sistema, aprendeu })[secao](corpo).catch((e) => corpo.append(el("p", { class: "nota erro" }, e.message)));
  }

  function naoLiberada() {
    return el("div", { class: "cartao estreita" },
      el("h3", {}, "Uma assistente que conversa de verdade"),
      el("p", {}, `Ela entende texto, áudio, foto e PDF, tira dúvidas, marca ${f().evento} e avisa quando alguém precisa de você. Também serve de secretária para a sua equipe, pelo WhatsApp.`),
      el("p", { class: "muted" }, "Enquanto ela não está ativa, o roteiro de botões continua atendendo."),
      dados.operador
        ? botao("Ativar nesta empresa", async () => { await pedir("liberar"); avisar("Assistente ativada"); await pagina(document.getElementById("conteudo")); })
        : el("a", { class: "btn", style: "text-decoration:none", href: CONTATO, target: "_blank", rel: "noopener" }, "Falar com a Cotidiana"));
  }

  const ia = () => dados.ia ?? {};
  async function salvar(mudancas) {
    const { ia: nova } = await pedir("salvar", { ia: { nome: "", corretor: "", conhecimento: "", ...ia(), ...mudancas } });
    dados.ia = nova;
    st.empresa.config = { ...(st.empresa.config ?? {}), ia: nova };
  }

  // ---------------------------------------------------------------- Geral
  async function geral(corpo) {
    const hoje = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Campo_Grande" });
    const uso = dados.uso ?? [], deHoje = uso.find((u) => u.dia === hoje)?.respostas ?? 0, doMes = uso.filter((u) => u.dia.slice(0, 7) === hoje.slice(0, 7)).reduce((n, u) => n + u.respostas, 0);
    const nome = ia().nome || "Sua assistente", ligada = ia().ativo !== false;
    const canal = st.canais.find((c) => c.ativo !== false);
    const nota = (t, tipo = "alerta") => el("p", { class: "nota " + tipo }, t);
    corpo.append(...[
      el("div", { class: "cartao painel-assistente" },
        el("div", { class: "avatar" }, nome[0].toUpperCase()),
        el("div", { class: "cresce" }, el("h3", {}, nome), el("p", { class: "muted" }, ligada ? canal ? `Atendendo no ${formatarFone(String(canal.numero_exibicao ?? "").replace(/\D/g, "")) || "WhatsApp"}` : "Pronta, esperando um número" : "Desligada: o roteiro de botões atende")),
        chave("", ligada, async (v, alvo) => {
          try { await salvar({ ativo: v }); avisar(v ? `${nome} está atendendo` : `${nome} foi desligada`); desenhar(); } catch (e) { alvo.checked = !v; avisar(e.message, true); }
        })),
      el("div", { class: "numeros" },
        el("div", {}, el("b", {}, deHoje), "respostas hoje"),
        el("div", {}, el("b", {}, doMes), "respostas no mês"),
        el("div", {}, el("b", {}, ia().limite_diario ?? 300), "limite por dia")),
      !dados.chave && nota("A inteligência artificial está sem chave no servidor. O roteiro de botões está atendendo."),
      dados.chave_aceita === false && nota("A chave da inteligência artificial foi recusada. Fale com a Cotidiana.", "erro"),
      dados.numero?.ok === false && nota(`O WhatsApp recusou o acesso do número. Troque o token em Ajustes. ${dados.numero.motivo ?? ""}`, "erro"),
      !canal && nota("Nenhum número conectado. Enquanto isso, você já pode configurar e testar."),
      !ia().conhecimento && nota(`Conte sobre ${segmento() === "juridico" ? "o escritório" : "a empresa"} logo abaixo. Sem isso, ela encaminha quase tudo para você.`),
    ].filter(Boolean));

    const e = {
      nome: el("input", { value: ia().nome ?? "", maxlength: 30, placeholder: "Ex.: Clara" }),
      corretor: el("input", { value: ia().corretor ?? "", maxlength: 60, placeholder: segmento() === "juridico" ? "Ex.: Dra. Marta Souza" : "Ex.: Marta Souza" }),
      conhecimento: el("textarea", { rows: 12, maxlength: 6000, placeholder: "Escreva como se explicasse a uma recepcionista no primeiro dia." }, ia().conhecimento ?? ""),
      limite_diario: el("input", { type: "number", min: 10, max: 2000, value: ia().limite_diario ?? 300 }),
    };
    for (const x of Object.values(e)) x.disabled = !ehAdmin();
    corpo.append(
      el("div", { class: "cartao" },
        el("h3", {}, "Como ela se apresenta"),
        el("div", { style: "height:.7rem" }),
        el("div", { class: "grade2" }, campo("Nome da assistente", e.nome), campo(f().quem, e.corretor)),
        campo(segmento() === "juridico" ? "Sobre o escritório" : "Sobre a empresa", e.conhecimento, "Ela só afirma o que estiver aqui ou no seu sistema. O que faltar, ela pergunta a você."),
        ehAdmin() && !ia().conhecimento && botao("Começar por um modelo", async () => { e.conhecimento.value ||= MODELOS[segmento()] ?? MODELOS.geral; e.conhecimento.focus(); }, "btn sec peq"),
        el("div", { style: "height:.8rem" }),
        campo("Limite de respostas por dia", e.limite_diario, "Protege contra gasto fora do normal. Ao chegar nele, o roteiro de botões assume."),
        ehAdmin() && botao("Salvar", async () => {
          await salvar(Object.fromEntries(Object.entries(e).map(([k, x]) => [k, x.value])));
          avisar("Salvo. Já vale na próxima mensagem.");
          desenhar();
        })),
      avisosNoCelular());
  }

  function avisosNoCelular() {
    const lugar = el("div", { class: "cartao" }, el("h3", {}, "Avisos neste aparelho"), el("p", { class: "muted" }, "Toca quando alguém precisa de você, mesmo com o painel fechado."));
    const pode = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    if (!pode) {
      lugar.append(el("p", { class: "nota" }, "No iPhone, primeiro use Compartilhar › Adicionar à Tela de Início e abra por lá."));
      return lugar;
    }
    const area = el("div", { class: "linha" });
    const mostrar = async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      const inscricao = await reg?.pushManager.getSubscription();
      area.replaceChildren(...(inscricao && Notification.permission === "granted"
        ? [el("span", { class: "pill ok" }, "Ligados"),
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
    mostrar().catch(() => {});
    lugar.append(area);
    return lugar;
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
    corpo.append(el("div", { class: "cartao" },
      el("h3", {}, "Converse com ela"),
      el("p", { class: "muted" }, "Ela responde de verdade, mas nada é enviado nem gravado. As linhas do meio mostram o que ela faria."),
      area,
      el("form", { class: "linha", style: "flex-wrap:nowrap", onsubmit: (e) => { e.preventDefault(); enviar(); } }, entrada, el("button", { class: "btn icone", type: "submit", "aria-label": "Enviar" }, ic("enviar"))),
      el("button", { class: "btn sec peq", style: "margin-top:.7rem", onclick: () => { conversa.length = 0; vazio(); } }, "Recomeçar")));
  }

  // -------------------------------------------------------- Quem comanda
  async function pessoas(corpo) {
    if (!ehAdmin()) return corpo.append(el("p", { class: "nota" }, "Só o administrador vê quem comanda a assistente."));
    const { pessoas: lista } = await pedir("pessoas"), dono = papel() === "dono";
    const e = {
      nome: el("input", { placeholder: "Ex.: Marta Souza", maxlength: 60 }),
      telefone: el("input", { type: "tel", placeholder: "67 99999-0000" }),
      funcao: el("select", {}, el("option", { value: "negocio" }, "Negócio: clientes, agenda e recados"), el("option", { value: "pessoal" }, "Pessoal: compromissos, contas e listas")),
    };
    corpo.append(el("div", { class: "cartao" },
      el("h3", {}, "Ela também é secretária"),
      el("p", { class: "muted" }, "Quando estes números escrevem ou mandam áudio para o WhatsApp da assistente, ela obedece em vez de atender."),
      lista.length
        ? lista.map((p) => el("div", { class: "item" },
          el("div", {}, el("b", {}, p.nome || "Sem nome"), el("div", { class: "muted" }, formatarChave(p.fone))),
          el("span", { class: "pill " + (p.funcao === "pessoal" ? "bot" : "humano") }, p.funcao === "pessoal" ? "Pessoal" : "Negócio"),
          dono && botao("Tirar", async () => { if (!confirm(`Tirar ${p.nome || "este número"}? A assistente passa a tratá-lo como cliente.`)) return; await pedir("pessoa_apagar", { fone: p.fone }); desenhar(); }, "btn sec peq")))
        : el("p", { class: "vazio" }, "Ninguém cadastrado ainda.")),
      dono
        ? el("div", { class: "cartao" },
          el("h3", {}, "Adicionar pessoa"), el("div", { style: "height:.7rem" }),
          el("div", { class: "grade2" }, campo("Nome", e.nome), campo("Celular com DDD", e.telefone)),
          campo("Função", e.funcao, "Cada número tem uma função. O que é pessoal só aparece para a própria pessoa."),
          botao("Adicionar", async () => {
            await pedir("pessoa_salvar", Object.fromEntries(Object.entries(e).map(([k, x]) => [k, x.value])));
            avisar("Pessoa adicionada");
            desenhar();
          }))
        : el("p", { class: "nota" }, "Só o dono da empresa pode mudar esta lista."),
      el("div", { class: "cartao" }, el("h3", {}, "O que dá para pedir"),
        el("p", {}, el("b", {}, "Negócio: "), segmento() === "imobiliario" ? "“Quem está esperando resposta?”, “Marca visita com o Danilo sábado às 9h”." : `“Quem está esperando resposta?”, “Confirma a ${f().evento} da Ana”, “Bloqueia sexta-feira”.`),
        el("p", { style: "margin-bottom:0" }, el("b", {}, "Pessoal: "), "“Dentista quinta às 15h”, “A fatura vence dia 10, 850 reais”, “Põe café na lista de compras”.")));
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
    corpo.append(el("div", { class: "cartao" },
      el("h3", {}, `Quando ela pode marcar ${f().evento}`),
      el("p", { class: "muted" }, "Ela oferece só estes horários, e você confirma cada um. Feriado ou viagem: peça a ela para bloquear os dias."),
      campo("Horários de início", e.horarios, "Separe por vírgula."),
      campo("Duração, em minutos", e.duracao),
      chave("Também no fim de semana", fds, (v) => { fds = v; }),
      el("div", { style: "height:.8rem" }),
      ehAdmin() && botao("Salvar horários", async () => {
        const horarios = e.horarios.value.split(/[,;\s]+/).filter(Boolean).map((x) => x.replace(/h$/i, ":00").replace(/h/i, ":").replace(/^(\d):/, "0$1:").replace(/^(\d{1,2})$/, (_, n) => n.padStart(2, "0") + ":00"));
        await pedir("horarios_salvar", { horarios, duracao: e.duracao.value, fim_de_semana: fds });
        avisar("Horários salvos");
        desenhar();
      })));
    if (ehAdmin()) corpo.append(await google());
  }

  async function google() {
    const cartao = el("div", { class: "cartao" }, el("h3", {}, "Google Agenda"));
    let s;
    try { s = await pedir("situacao", {}, "agenda-google"); } catch (e) { cartao.append(el("p", { class: "nota erro" }, e.message)); return cartao; }
    if (!s.email) { cartao.append(el("p", { class: "muted" }, "Ainda não disponível neste servidor.")); return cartao; }
    if (s.conta) {
      cartao.append(
        el("p", {}, el("span", { class: "pill " + (s.conta.erro ? "erro" : "ok") }, s.conta.erro ? "Com problema" : "Ligado"), " ", s.conta.calendario),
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
      botao("Ligar", async () => { const r = await pedir("conectar", { calendario: email.value }, "agenda-google"); avisar(r.erro ?? "Google Agenda ligado", !!r.erro); desenhar(); }));
    return cartao;
  }

  // ------------------------------------------------------------- Sistema
  async function sistema(corpo) {
    if (!ehAdmin()) return corpo.append(el("p", { class: "nota" }, "Só o administrador vê a ligação com o sistema."));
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
    corpo.append(el("div", { class: "cartao" },
      el("h3", {}, "Ligue o sistema que você já usa"),
      el("p", { class: "muted" }, `A assistente passa a ${exemplo}, na hora. Os dados continuam no seu sistema.`),
      c && el("p", {}, el("span", { class: "pill " + (c.ativo ? "ok" : c.erro ? "erro" : "aguardando") }, c.ativo ? "Ligado" : c.erro ? "Com problema" : "Falta testar"), " ", c.nome),
      c?.erro && el("p", { class: "nota erro" }, c.erro),
      campo("Endereço do conector", url),
      dono && el("div", { class: "linha" },
        c ? botao("Testar ligação", async () => url.value.trim() === c.url ? await testarLigacao() : await ligar()) : botao("Gerar chave", () => ligar()),
        c && botao("Trocar chave", async () => { if (confirm("Gerar outra chave? A atual para de funcionar na hora.")) await ligar(true); }, "btn sec"),
        c && botao("Desligar", async () => { if (confirm("Desligar o sistema? A assistente deixa de consultar.")) { await pedir("conector_apagar"); desenhar(); } }, "btn sec")),
      el("p", { class: "muted", style: "margin-bottom:0" }, "Para quem cuida do sistema: ", el("a", { href: DOCS, target: "_blank", rel: "noopener" }, "como criar o conector"), ".")));
    if (c?.ferramentas?.length) {
      corpo.append(el("div", { class: "cartao" }, el("h3", {}, "O que ela pode fazer lá"),
        c.ferramentas.map((x) => el("div", { class: "item" }, el("div", {}, el("b", {}, x.nome.replace(/_/g, " ")), el("div", { class: "muted" }, x.descricao)),
          el("span", { class: "pill " + (x.grava ? "aguardando" : "ok") }, x.grava ? "Grava" : "Consulta"), x.quem === "equipe" && el("span", { class: "pill" }, "Só equipe")))));
    }
  }

  // ------------------------------------------------------ O que aprendeu
  async function aprendeu(corpo) {
    const { licoes, analises } = await pedir("aprendizados");
    corpo.append(
      el("div", { class: "cartao" },
        el("h3", {}, "Lições"),
        el("p", { class: "muted" }, "Ela relê as conversas que esfriaram e tira lições de atendimento. Desligue a que não servir."),
        licoes.length ? licoes.map((l) => el("div", { class: "item" },
          el("div", {}, l.texto, l.motivo && el("div", { class: "muted" }, l.motivo)),
          chave("", l.ativa, async (v, alvo) => { try { await pedir("aprendizado_mudar", { id: l.id, ativa: v }); avisar(v ? "Lição ligada" : "Lição desligada"); } catch (e) { alvo.checked = !v; avisar(e.message, true); } })))
          : el("p", { class: "vazio" }, "Nenhuma lição ainda. Elas aparecem depois das primeiras conversas.")),
      analises.length ? el("div", { class: "cartao" },
        el("h3", {}, "Últimos atendimentos"), el("div", { style: "height:.4rem" }),
        analises.map((a) => el("div", { class: "item" },
          el("div", {}, a.resumo, a.faltou?.length ? el("div", { class: "muted" }, "Faltou: " + a.faltou.join(" ")) : null),
          el("span", { class: "pill " + (a.nota >= 8 ? "ok" : a.nota >= 5 ? "aguardando" : "erro") }, `Nota ${a.nota}`),
          a.contato_id && el("button", { class: "btn sec peq", onclick: () => abrirConversaDoContato(a.contato_id) }, "Ver")))) : "");
  }

  // ================================================================ Agenda
  async function paginaAgenda(cont) {
    const base = el("div", { class: "pagina" }, el("div", { class: "linha entre estreita" }, el("h2", {}, "Agenda"),
      el("button", { class: "btn", style: "margin-bottom:1rem", onclick: () => formulario() }, ic("novo"), `Nova ${f().evento}`)));
    cont.replaceChildren(base);
    const hoje = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Campo_Grande" });
    const { data, error } = await sb.from("crm_visitas").select("id, data, hora, duracao, status, crm_clientes(nome, telefone, contato_id)")
      .eq("empresa_id", st.empresa.id).gte("data", hoje).neq("status", "Cancelada").order("data").order("hora").limit(200);
    if (st.aba !== "agenda") return;
    if (error) return base.append(el("p", { class: "nota erro estreita" }, "Não consegui abrir a agenda."));
    if (!data.length) return base.append(el("div", { class: "cartao vazio estreita" }, ic("agenda"), `Nenhuma ${f().evento} marcada. As que a assistente reservar aparecem aqui para você confirmar.`));
    const mudar = async (v, status, msg) => {
      const { error: e } = await sb.from("crm_visitas").update({ status }).eq("id", v.id);
      if (e) return avisar("Não consegui salvar.", true);
      avisar(msg);
      paginaAgenda(cont);
    };
    let dia = "";
    for (const v of data) {
      if (v.data !== dia) {
        dia = v.data;
        base.append(el("div", { class: "dia estreita" }, (v.data === hoje ? "Hoje, " : "") + new Date(v.data + "T12:00:00").toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long" })));
      }
      const x = v.crm_clientes;
      base.append(el("div", { class: "compromisso estreita" },
        el("span", { class: "hora" }, v.hora.slice(0, 5)),
        el("div", {}, el("b", {}, x?.nome ?? "Cliente"), el("div", { class: "muted" }, [x?.telefone, `${v.duracao} min`].filter(Boolean).join(" · "), " ", el("span", { class: "pill " + (v.status === "Confirmada" ? "ok" : v.status === "Realizada" ? "" : "aguardando") }, v.status))),
        el("div", { class: "linha acoes" },
          v.status === "A confirmar" && el("button", { class: "btn peq", onclick: () => mudar(v, "Confirmada", "Confirmada. Avise a pessoa pela conversa.") }, "Confirmar"),
          x?.contato_id && el("button", { class: "btn sec peq", onclick: () => abrirConversaDoContato(x.contato_id) }, "Conversa"),
          v.status !== "Realizada" && el("button", { class: "btn perigo peq", onclick: () => confirm(`Cancelar a ${f().evento} de ${x?.nome ?? "cliente"}?`) && mudar(v, "Cancelada", "Cancelada. Avise a pessoa pela conversa.") }, "Cancelar"))));
    }
  }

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
    }, el("div", { style: "height:.6rem" }), campo("Cliente", e.nome, "Escolha da lista ou escreva um nome novo."), el("datalist", { id: "clientes" }, (clientes ?? []).map((c) => el("option", { value: rotulo(c) }))),
    el("div", { class: "grade2" }, campo("Dia", e.data), campo("Hora", e.hora)), campo("Duração, em minutos", e.duracao), el("button", { class: "btn", type: "submit" }, "Marcar")));
  }

  return { pagina, paginaAgenda };
}
