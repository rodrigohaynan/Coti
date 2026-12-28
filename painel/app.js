// =====================================================================
// Cotidiana Atende — painel de atendimento
// =====================================================================
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { iniciar, responder, validarFluxo } from "./motor.js";
import { criarAssistente } from "./assistente.js";
import { ic } from "./icones.js";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./config.js";

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const raiz = document.getElementById("app");

const ETAPAS = {
  imobiliario: [
    ["novo", "Novo"], ["atendimento", "Em atendimento"], ["visita", "Visita agendada"],
    ["proposta", "Proposta"], ["fechado", "Fechado"], ["perdido", "Perdido"],
  ],
  juridico: [
    ["novo", "Novo"], ["triagem", "Triagem"], ["consulta", "Consulta agendada"],
    ["contratado", "Contratado"], ["nao_contratado", "Não contratado"],
  ],
  geral: [["novo", "Novo"], ["atendimento", "Em atendimento"], ["concluido", "Concluído"], ["perdido", "Perdido"]],
};
const STATUS = { bot: "Robô", aguardando: "Na fila", humano: "Em atendimento", encerrada: "Encerrada" };
const FILTROS = [["aguardando", "Na fila"], ["humano", "Em atendimento"], ["bot", "Com o robô"], ["todas", "Todas"], ["encerrada", "Encerradas"]];

const st = {
  sessao: null,
  empresas: [],
  empresa: null,
  aba: "conversas",
  filtro: "aguardando",
  conversas: [],
  atual: null,
  mensagens: [],
  respostas: [],
  imoveis: [],
  canais: [],
  canalRealtime: null,
};

// ---------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------
function el(tag, attrs = {}, ...filhos) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k === "checked" || k === "disabled") n[k] = !!v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k === "class") n.className = v;
    else if (k === "value") n.value = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const f of filhos.flat()) {
    if (f === null || f === undefined || f === false) continue;
    n.append(f instanceof Node ? f : document.createTextNode(String(f)));
  }
  return n;
}

let avisoTimer;
function avisar(msg, erro = false) {
  const a = document.getElementById("aviso");
  a.textContent = msg;
  a.className = "mostrar" + (erro ? " erro" : "");
  clearTimeout(avisoTimer);
  avisoTimer = setTimeout(() => (a.className = ""), 3500);
}

const hora = (d) => d ? new Date(d).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "";
function quando(d) {
  if (!d) return "";
  const dt = new Date(d);
  const hoje = new Date();
  if (dt.toDateString() === hoje.toDateString()) return hora(d);
  return dt.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}
const iniciais = (nome) => ((nome || "").match(/[\p{L}\p{N}]+/gu) ?? ["?"]).slice(0, 2).map((p) => p[0].toUpperCase()).join("");
const formatarFone = (wa) => {
  const d = String(wa || "").replace(/\D/g, "");
  // O WhatsApp entrega celular antigo sem o nono dígito
  if (/^55\d{2}[6-9]\d{7}$/.test(d)) return `(${d.slice(2, 4)}) 9${d.slice(4, 8)}-${d.slice(8)}`;
  if (d.startsWith("55") && d.length >= 12) return `(${d.slice(2, 4)}) ${d.slice(4, -4)}-${d.slice(-4)}`;
  return wa;
};
const nomeContato = (c) => c?.contatos?.nome || formatarFone(c?.contatos?.wa_id);
const segmento = () => st.empresa?.segmento ?? "geral";
const papel = () => st.empresa?.papel;
const ehAdmin = () => ["dono", "admin"].includes(papel());
const PAPEIS = { dono: "Dono", admin: "Administrador", atendente: "Atendente" };
const NEGOCIOS = { imobiliario: "Imóveis", juridico: "Jurídico", geral: "Comércio e serviços" };
const emailDaConta = () => st.sessao?.user?.email ?? "";

function modal(titulo, conteudo, aoFechar) {
  const fundo = el("div", { class: "modal-fundo", onclick: (e) => e.target === fundo && fechar() });
  const fechar = () => { fundo.remove(); aoFechar?.(); };
  fundo.append(el("div", { class: "modal", role: "dialog", "aria-label": titulo },
    el("div", { class: "modal-topo" }, el("h3", {}, titulo), el("button", { class: "fechar", "aria-label": "Fechar", onclick: fechar }, ic("fechar"))),
    conteudo));
  document.body.append(fundo);
  return fechar;
}

async function erroDaFuncao(error) {
  try {
    const corpo = await error.context.json();
    return corpo.mensagem || corpo.erro || error.message;
  } catch {
    return error.message;
  }
}

// ---------------------------------------------------------------------
// Autenticação e empresa
// ---------------------------------------------------------------------
async function inicio() {
  const { data } = await sb.auth.getSession();
  st.sessao = data.session;
  sb.auth.onAuthStateChange((_e, sessao) => {
    const mudou = !!sessao !== !!st.sessao;
    st.sessao = sessao;
    if (mudou) carregarEmpresas();
  });
  await carregarEmpresas();
}

async function carregarEmpresas() {
  if (!st.sessao) return telaLogin();
  const { data, error } = await sb.from("membros")
    .select("papel, empresas(id, nome, segmento, config)")
    .eq("user_id", st.sessao.user.id);
  if (error) return avisar(error.message, true);
  st.empresas = (data ?? []).map((m) => ({ ...m.empresas, papel: m.papel }));
  if (!st.empresas.length) return telaNovaEmpresa();
  const salva = localStorage.getItem("empresa");
  await trocarEmpresa(st.empresas.find((e) => e.id === salva)?.id ?? st.empresas[0].id);
}

function telaLogin() {
  const email = el("input", { type: "email", autocomplete: "email", required: true });
  const senha = el("input", { type: "password", autocomplete: "current-password", required: true, minlength: 6 });
  const entrar = async (criar) => {
    const fn = criar ? sb.auth.signUp : sb.auth.signInWithPassword;
    const { error, data } = await fn.call(sb.auth, { email: email.value.trim(), password: senha.value });
    if (error) return avisar(error.message, true);
    if (criar && !data.session) avisar("Conta criada! Confirme pelo link enviado ao seu e-mail.");
  };
  raiz.replaceChildren(el("div", { class: "tela-login" },
    el("form", { class: "cartao", onsubmit: (e) => { e.preventDefault(); entrar(false); } },
      el("div", { class: "logo", style: "margin-bottom:.3rem" }, "Cotidiana ", el("span", {}, "Atende")),
      el("p", { class: "muted", style: "margin:0 0 1.2rem" }, "Sua equipe e sua assistente no mesmo WhatsApp."),
      el("div", { class: "campo" }, el("label", {}, "E-mail"), email),
      el("div", { class: "campo" }, el("label", {}, "Senha"), senha),
      el("div", { class: "linha" },
        el("button", { class: "btn", type: "submit" }, "Entrar"),
        el("button", { class: "btn sec", type: "button", onclick: () => entrar(true) }, "Criar conta")))));
}

function telaNovaEmpresa(outra = false) {
  const nome = el("input", { placeholder: "Ex.: Souza Advocacia", required: true });
  const seg = el("select", {},
    el("option", { value: "imobiliario" }, "Imóveis: corretor ou imobiliária"),
    el("option", { value: "juridico" }, "Jurídico: escritório ou advogado"),
    el("option", { value: "geral" }, "Comércio e serviços: outras empresas"));
  raiz.replaceChildren(el("div", { class: "tela-login" },
    el("form", {
      class: "cartao",
      onsubmit: async (e) => {
        e.preventDefault();
        const { data: nova, error } = await sb.rpc("criar_empresa", { p_nome: nome.value.trim(), p_segmento: seg.value });
        if (error) return avisar(error.message, true);
        if (nova) localStorage.setItem("empresa", nova);
        st.aba = "assistente";
        await carregarEmpresas();
      },
    },
    el("div", { class: "logo" }, outra ? "Nova empresa" : "Vamos começar"),
    el("p", { class: "muted" }, "Cadastre a empresa que vai atender pelo WhatsApp. A assistente já vem preparada para o tipo de negócio."),
    el("div", { class: "campo" }, el("label", {}, "Nome da empresa"), nome),
    el("div", { class: "campo" }, el("label", {}, "Tipo de negócio"), seg),
    el("div", { class: "linha" },
      el("button", { class: "btn", type: "submit" }, "Criar empresa"),
      el("button", { class: "btn sec", type: "button", onclick: () => outra ? desenhar() : sb.auth.signOut() }, outra ? "Voltar" : "Sair")))));
}

async function trocarEmpresa(id) {
  st.empresa = st.empresas.find((e) => e.id === id);
  localStorage.setItem("empresa", id);
  st.atual = null;
  const [conv, resp, imov, can] = await Promise.all([
    carregarConversas(false),
    sb.from("respostas_rapidas").select("*").eq("empresa_id", id).order("atalho"),
    sb.from("imoveis").select("*").eq("empresa_id", id).order("codigo"),
    sb.from("canais_whatsapp").select("*").eq("empresa_id", id),
  ]);
  st.respostas = resp.data ?? [];
  st.imoveis = imov.data ?? [];
  st.todosCanais = can.data ?? [];
  st.canais = st.todosCanais.filter((c) => c.tipo !== "instagram");
  st.filtro = st.conversas.some((c) => c.status === "aguardando") ? "aguardando" : "todas";
  assinarTempoReal();
  desenhar();
}

// ---------------------------------------------------------------------
// Tempo real
// ---------------------------------------------------------------------
let recarregarTimer;
function assinarTempoReal() {
  if (st.canalRealtime) sb.removeChannel(st.canalRealtime);
  const filtro = `empresa_id=eq.${st.empresa.id}`;
  st.canalRealtime = sb.channel(`empresa-${st.empresa.id}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "conversas", filter: filtro }, () => {
      clearTimeout(recarregarTimer);
      recarregarTimer = setTimeout(() => carregarConversas(true), 300);
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "mensagens", filter: filtro }, ({ new: m }) => {
      if (!st.atual || m.conversa_id !== st.atual.id) return;
      const i = st.mensagens.findIndex((x) => x.id === m.id);
      if (i >= 0) st.mensagens[i] = m;
      else st.mensagens.push(m);
      desenharMensagens(true);
      if (m.direcao === "entrada") sb.rpc("marcar_lida", { p_conversa: m.conversa_id });
    })
    .subscribe();
}

// ---------------------------------------------------------------------
// Layout principal
// ---------------------------------------------------------------------
function desenhar() {
  const naFila = st.conversas.filter((c) => c.status === "aguardando").length;
  const abas = [
    ["conversas", "chat", "Conversas", naFila],
    ["leads", segmento() === "juridico" ? "casos" : "leads", { juridico: "Casos", geral: "Pedidos" }[segmento()] ?? "Leads"],
    segmento() === "imobiliario" ? ["imoveis", "casa", "Imóveis"] : ["agenda", "agenda", "Agenda"],
    ["assistente", "assistente", "Assistente"],
    ["config", "ajustes", "Ajustes"],
  ];
  if (!abas.some(([id]) => id === st.aba)) st.aba = "conversas";
  raiz.replaceChildren(el("div", { class: "app" },
    el("header", { class: "topo" },
      el("button", { class: "troca-empresa", "aria-haspopup": "dialog", onclick: escolherEmpresa },
        el("span", { class: "marca", "aria-hidden": "true" }, ic("chat")),
        el("span", { class: "cresce" }, el("b", {}, st.empresa.nome), el("small", {}, "Cotidiana Atende")),
        ic("abaixo")),
      el("button", { class: "conta", "aria-label": `Sua conta: ${emailDaConta()}`, title: emailDaConta(), onclick: () => modal("Sua conta", conteudoDaConta()) }, (emailDaConta()[0] ?? "?").toUpperCase())),
    el("nav", { class: "abas" }, abas.map(([id, icone, rotulo, n]) =>
      el("button", { class: st.aba === id ? "ativa" : "", "aria-current": st.aba === id ? "page" : null, onclick: () => { st.aba = id; desenhar(); } },
        el("span", { class: "icone" }, ic(icone)), rotulo, id === "conversas" ? el("span", { class: "badge" }, n || "") : null))),
    el("main", { id: "conteudo" })));
  // no celular as abas ficam embaixo
  if (matchMedia("(max-width: 899px)").matches) raiz.firstChild.append(raiz.querySelector(".abas"));

  ({
    conversas: paginaConversas, leads: paginaLeads, imoveis: paginaImoveis, config: paginaConfig,
    assistente: () => assistente.pagina(document.getElementById("conteudo")), agenda: () => assistente.paginaAgenda(document.getElementById("conteudo")),
  })[st.aba]();
}

// ---------------------------------------------------------------------
// Conversas
// ---------------------------------------------------------------------
async function carregarConversas(redesenhar) {
  if (!st.empresa) return;
  const { data, error } = await sb.from("conversas")
    .select("*, contatos(nome, wa_id, tags)")
    .eq("empresa_id", st.empresa.id)
    .order("ultima_mensagem_em", { ascending: false, nullsFirst: false })
    .limit(300);
  if (error) return avisar(error.message, true);
  st.conversas = data ?? [];
  if (st.atual) st.atual = st.conversas.find((c) => c.id === st.atual.id) ?? st.atual;
  if (redesenhar) {
    if (st.aba === "conversas") {
      desenharLista();
      desenharTopoChat();
    }
    const badge = document.querySelector(".abas button .badge");
    const n = st.conversas.filter((c) => c.status === "aguardando").length;
    if (badge) badge.textContent = n || "";
  }
}

function paginaConversas() {
  document.getElementById("conteudo").replaceChildren(
    el("div", { class: "conversas" + (st.atual ? " com-chat" : ""), id: "conversas" },
      el("section", { class: "lista", id: "lista" }),
      el("section", { class: "chat", id: "chat" })),
  );
  desenharLista();
  desenharChat();
}

function desenharLista() {
  const lista = document.getElementById("lista");
  if (!lista) return;
  const visiveis = st.conversas.filter((c) =>
    st.filtro === "todas" ? c.status !== "encerrada" : c.status === st.filtro
  );
  lista.replaceChildren(
    el("div", { class: "filtros" }, FILTROS.map(([id, rotulo]) => {
      const n = id === "todas" ? 0 : st.conversas.filter((c) => c.status === id).length;
      return el("button", { class: st.filtro === id ? "ativo" : "", onclick: () => { st.filtro = id; desenharLista(); } },
        rotulo, n && id !== "encerrada" ? ` (${n})` : "");
    })),
    ...(visiveis.length
      ? visiveis.map((c) =>
        el("div", { class: "item-conversa" + (st.atual?.id === c.id ? " atual" : ""), onclick: () => abrirConversa(c) },
          el("div", { class: "avatar" }, iniciais(c.contatos?.nome || "")),
          el("div", { style: "min-width:0" },
            el("div", { class: "nome" }, nomeContato(c)),
            el("div", { class: "previa" }, c.ultima_mensagem ?? "")),
          el("div", { class: "lado" },
            quando(c.ultima_mensagem_em),
            c.nao_lidas ? el("span", { class: "badge" }, c.nao_lidas) : el("span", { class: `pill ${c.status}` }, STATUS[c.status]))))
      : [el("div", { class: "vazio" }, ic("chat"), st.conversas.length ? "Nada por aqui neste filtro." : "Nenhuma conversa ainda. Quando alguém mandar mensagem no seu WhatsApp, ela aparece aqui.")]),
  );
}

async function abrirConversa(c) {
  st.atual = c;
  st.mensagens = [];
  document.getElementById("conversas")?.classList.add("com-chat");
  desenharLista();
  desenharChat();
  const { data } = await sb.from("mensagens").select("*").eq("conversa_id", c.id).order("criado_em").limit(500);
  st.mensagens = data ?? [];
  desenharMensagens(true);
  if (c.nao_lidas) {
    await sb.rpc("marcar_lida", { p_conversa: c.id });
    c.nao_lidas = 0;
    desenharLista();
  }
}

function desenharChat() {
  const chat = document.getElementById("chat");
  if (!chat) return;
  if (!st.atual) {
    chat.replaceChildren(el("div", { class: "vazio", style: "grid-row:1/-1;align-self:center" }, ic("chat"), "Escolha uma conversa ao lado."));
    return;
  }
  chat.replaceChildren(
    el("div", { class: "chat-topo", id: "chat-topo" }),
    el("div", { class: "mensagens", id: "mensagens" }),
    el("div", { class: "compositor", id: "compositor" }),
  );
  desenharTopoChat();
  desenharMensagens(true);
  desenharCompositor();
}

function desenharTopoChat() {
  const topo = document.getElementById("chat-topo");
  if (!topo || !st.atual) return;
  const c = st.atual;
  const mudar = async (dados, msg) => {
    const { error } = await sb.from("conversas").update(dados).eq("id", c.id);
    if (error) return avisar(error.message, true);
    Object.assign(c, dados);
    avisar(msg);
    desenharTopoChat();
    desenharLista();
  };
  topo.replaceChildren(...[
    el("button", {
      class: "voltar", "aria-label": "Voltar", onclick: () => {
        st.atual = null;
        document.getElementById("conversas").classList.remove("com-chat");
        desenharLista();
      },
    }, ic("voltar")),
    el("div", { class: "avatar" }, iniciais(c.contatos?.nome || "")),
    el("div", { class: "quem" },
      el("b", {}, nomeContato(c)),
      el("span", { class: "muted fone" }, formatarFone(c.contatos?.wa_id)), " ",
      el("span", { class: `pill ${c.status}` }, STATUS[c.status])),
    c.status !== "humano" && c.status !== "encerrada"
      ? el("button", { class: "btn peq", onclick: () => mudar({ status: "humano", atribuida_a: st.sessao.user.id }, "Você assumiu a conversa") }, "Assumir")
      : null,
    c.status !== "encerrada" ? el("button", { class: "btn sec peq icone", "aria-label": "Mais opções", "aria-haspopup": "menu", onclick: (e) => { e.stopPropagation(); menuDaConversa(topo, c, mudar); } }, ic("mais")) : null,
  ].filter(Boolean));
}

function menuDaConversa(topo, c, mudar) {
  if (topo.querySelector(".menu")) return topo.querySelector(".menu").remove();
  const comIA = !!c.fluxo_estado?.ia; // a assistente continua de onde parou; o roteiro de botões recomeça
  const devolver = async () => {
    if (!confirm(comIA ? "Devolver à assistente? Se o cliente estiver esperando, ela responde agora." : "Devolver ao robô? Na próxima mensagem do cliente ele recomeça o atendimento do início.")) return;
    if (!comIA) return mudar({ status: "bot", fluxo_estado: {}, atribuida_a: null }, "O robô volta a responder na próxima mensagem");
    const { data, error } = await sb.functions.invoke("robo-ia", { body: { empresa_id: st.empresa.id, acao: "retomar", conversa_id: c.id } });
    if (error) return avisar(await erroDaFuncao(error), true);
    c.status = "bot";
    avisar(data.respondendo ? "A assistente está respondendo" : "Devolvida à assistente");
    desenharTopoChat();
    desenharLista();
  };
  const m = el("div", { class: "menu", role: "menu" },
    c.status !== "bot" ? el("button", { role: "menuitem", onclick: devolver }, comIA ? "Devolver à assistente" : "Devolver ao robô") : null,
    el("button", { role: "menuitem", class: "perigo", onclick: () => confirm("Encerrar esta conversa?") && mudar({ status: "encerrada" }, "Conversa encerrada") }, "Encerrar conversa"));
  topo.append(m);
  document.addEventListener("click", () => m.remove(), { once: true });
}

let midiaCache = new Map();
async function carregarMidia(m, alvo) {
  try {
    let url = midiaCache.get(m.id);
    if (!url) {
      const { data } = await sb.auth.getSession();
      const r = await fetch(`${SUPABASE_URL}/functions/v1/midia?mensagem_id=${m.id}`, {
        headers: { Authorization: `Bearer ${data.session.access_token}`, apikey: SUPABASE_ANON_KEY },
      });
      if (!r.ok) throw new Error((await r.json()).erro);
      url = URL.createObjectURL(await r.blob());
      midiaCache.set(m.id, url);
    }
    const tipo = m.tipo;
    alvo.replaceWith(
      tipo === "image" || tipo === "sticker" ? el("img", { src: url, alt: "Imagem recebida" })
        : tipo === "audio" ? el("audio", { src: url, controls: true })
        : tipo === "video" ? el("video", { src: url, controls: true })
        : el("a", { href: url, download: m.conteudo?.document?.filename ?? "arquivo" }, "⬇️ Baixar arquivo"),
    );
  } catch (e) {
    avisar(e.message || "Não foi possível abrir a mídia", true);
  }
}

function desenharMensagens(rolar) {
  const area = document.getElementById("mensagens");
  if (!area) return;
  let diaAnterior = "";
  const itens = [];
  for (const m of st.mensagens) {
    const dia = new Date(m.criado_em).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "short" });
    if (dia !== diaAnterior) {
      itens.push(el("div", { class: "separador" }, dia));
      diaAnterior = dia;
    }
    const temMidia = m.direcao === "entrada" && m.conteudo?.midia_id;
    const rotulos = { image: "📷 Ver imagem", audio: "🎤 Ouvir áudio", video: "🎬 Ver vídeo", document: "📄 Abrir documento", sticker: "Ver figurinha" };
    const check = m.direcao === "saida"
      ? el("span", { class: m.status === "lida" ? "lida" : m.status === "falhou" ? "falhou" : "", title: m.erro ?? "" },
        { pendente: " ·", enviada: " ✓", entregue: " ✓✓", lida: " ✓✓", falhou: " ⚠ falhou" }[m.status] ?? "")
      : null;
    const btnMidia = temMidia ? el("button", { class: "btn sec peq", onclick: (e) => carregarMidia(m, e.currentTarget) }, rotulos[m.tipo] ?? "Abrir mídia") : null;
    itens.push(el("div", { class: `bolha ${m.direcao}${m.autor === "bot" ? " bot" : ""}` },
      btnMidia,
      m.texto ?? (temMidia ? "" : `[${m.tipo}]`),
      el("div", { class: "meta" }, m.autor === "bot" ? "🤖 " : "", hora(m.criado_em), check)));
  }
  area.replaceChildren(...itens);
  if (rolar) area.scrollTop = area.scrollHeight;
}

function janelaAberta(c) {
  return c.ultima_entrada_em && Date.now() - new Date(c.ultima_entrada_em).getTime() < 24 * 3600 * 1000;
}

async function enviarPainel(corpo) {
  const { data, error } = await sb.functions.invoke("enviar-mensagem", { body: { conversa_id: st.atual.id, ...corpo } });
  if (error) {
    avisar(await erroDaFuncao(error), true);
    return false;
  }
  if (data?.mensagem && !st.mensagens.some((m) => m.id === data.mensagem.id)) {
    st.mensagens.push(data.mensagem);
    desenharMensagens(true);
  }
  st.atual.status = "humano";
  desenharTopoChat();
  return true;
}

function desenharCompositor() {
  const comp = document.getElementById("compositor");
  if (!comp || !st.atual) return;
  const c = st.atual;
  if (c.status === "encerrada") {
    comp.replaceChildren(el("div", { class: "muted" }, "Conversa encerrada. Se o cliente escrever de novo, uma nova conversa começa."));
    return;
  }
  if (!janelaAberta(c)) {
    const nome = el("input", { placeholder: "Nome do modelo aprovado (ex.: retorno_contato)" });
    const params = el("input", { placeholder: "Variáveis separadas por | (opcional)" });
    comp.replaceChildren(
      el("div", { class: "aviso-janela" }, "Já se passaram 24h desde a última mensagem do cliente. Pela regra da Meta, agora só dá para enviar um modelo (template) aprovado."),
      nome, params,
      el("button", {
        class: "btn", onclick: async () => {
          if (!nome.value.trim()) return avisar("Informe o nome do modelo", true);
          const ok = await enviarPainel({
            template: { nome: nome.value.trim(), parametros: params.value ? params.value.split("|").map((s) => s.trim()) : [] },
          });
          if (ok) avisar("Modelo enviado");
        },
      }, "Enviar modelo"),
    );
    return;
  }

  const caixa = el("textarea", { rows: 1, placeholder: "Mensagem", title: "Digite / para as respostas rápidas" });
  const sugestoes = el("div", { class: "sugestoes" });
  const enviarTexto = async () => {
    const texto = caixa.value.trim();
    if (!texto) return;
    caixa.value = "";
    sugestoes.replaceChildren();
    const ok = await enviarPainel({ texto });
    if (!ok) caixa.value = texto;
  };
  caixa.addEventListener("input", () => {
    caixa.style.height = "auto";
    caixa.style.height = Math.min(caixa.scrollHeight, 160) + "px";
    const m = caixa.value.match(/^\/(\S*)$/);
    sugestoes.replaceChildren(...(m
      ? st.respostas.filter((r) => r.atalho.toLowerCase().startsWith(m[1].toLowerCase())).slice(0, 5).map((r) =>
        el("button", { onclick: () => { caixa.value = r.texto; sugestoes.replaceChildren(); caixa.focus(); } }, el("b", {}, "/" + r.atalho), " — ", r.texto.slice(0, 80)))
      : []));
  });
  caixa.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !matchMedia("(pointer: coarse)").matches) {
      e.preventDefault();
      enviarTexto();
    }
  });
  const btnImovel = segmento() === "imobiliario" && st.imoveis.length
    ? el("button", { class: "btn sec icone", title: "Enviar ficha de imóvel", "aria-label": "Enviar ficha de imóvel", onclick: escolherImovelParaEnviar }, ic("casa"))
    : null;
  comp.replaceChildren(sugestoes, el("div", { class: "linha" }, btnImovel, caixa, el("button", { class: "btn icone", "aria-label": "Enviar", onclick: enviarTexto }, ic("enviar"))));
}

function escolherImovelParaEnviar() {
  const busca = el("input", { placeholder: "Buscar por código, bairro ou título" });
  const lista = el("div");
  const desenhar = () => {
    const t = busca.value.toLowerCase();
    lista.replaceChildren(...st.imoveis.filter((i) => i.ativo && `${i.codigo} ${i.titulo} ${i.bairro ?? ""}`.toLowerCase().includes(t)).map((i) =>
      el("div", { class: "item-conversa", style: "grid-template-columns:1fr auto", onclick: async () => { fechar(); if (await enviarPainel({ imovel_id: i.id })) avisar("Ficha enviada"); } },
        el("div", {}, el("b", {}, `${i.codigo} · ${i.titulo}`), el("div", { class: "muted" }, [i.bairro, i.cidade].filter(Boolean).join(" – "))),
        el("span", { class: "muted" }, moeda(i.valor)))));
  };
  busca.addEventListener("input", desenhar);
  desenhar();
  const fechar = modal("Enviar imóvel", el("div", {}, busca, lista));
}

// ---------------------------------------------------------------------
// Leads / casos
// ---------------------------------------------------------------------
async function paginaLeads() {
  const cont = document.getElementById("conteudo");
  cont.replaceChildren(el("div", { class: "pagina" }, el("p", { class: "muted" }, "Carregando…")));
  const { data, error } = await sb.from("leads").select("*, contatos(nome, wa_id)")
    .eq("empresa_id", st.empresa.id).order("criado_em", { ascending: false }).limit(500);
  if (error) return avisar(error.message, true);
  const etapas = ETAPAS[segmento()] ?? ETAPAS.geral;
  const rotuloCampo = { interesse: "Interesse", motivo: "Motivo", tipo: "Tipo", regiao: "Região", faixa: "Faixa", pagamento: "Pagamento", area: "Área", nome_completo: "Nome", imovel: "Imóvel", assunto: "Assunto",
    parte_contraria: "Outra parte", processo: "Processo", prazo: "Prazo", cidade: "Cidade", documentos: "Documentos", melhor_horario: "Melhor horário", telefone: "Telefone", email: "E-mail", consulta: "Consulta", visita: "Visita",
    pedido: "Pedido", empresa: "Empresa", cnpj: "CNPJ", ramo: "Ramo", resumo: "Resumo", quartos: "Quartos", urgente: "Urgente", fin_nome: "Nome completo", fin_cpf: "CPF", fin_renda: "Renda", fin_nascimento: "Nascimento", fin_entrada: "Entrada", fin_valor: "Valor do imóvel" };
  const ordem = ["resumo", "pedido", "assunto", "area", "interesse", "prazo", "consulta", "visita"];
  const legivel = (k) => rotuloCampo[k] ?? (k.replace(/^fin_/, "").replace(/_/g, " ").replace(/^./, (x) => x.toUpperCase()));
  const linhasDe = (d) => Object.entries(d ?? {}).filter(([k, v]) => v && !["nome", "urgente"].includes(k) && !/_(qual|opcao)$/.test(k))
    .sort(([a], [b]) => (ordem.indexOf(a) + 1 || 99) - (ordem.indexOf(b) + 1 || 99));
  const pares = (ls) => ls.flatMap(([k, v]) => [el("div", {}, el("dt", {}, legivel(k)), el("dd", {}, String(v)))]);

  const card = (l) => el("div", { class: "lead" + (l.dados?.urgente ? " urgente" : "") },
    el("b", { class: "titulo" }, l.dados?.nome_completo || l.contatos?.nome || formatarFone(l.contatos?.wa_id), " ", l.dados?.urgente ? el("span", { class: "pill erro" }, "Urgente") : null),
    el("div", { class: "muted" }, new Date(l.criado_em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }), l.origem === "anuncio" ? " · anúncio" : ""),
    el("dl", {}, pares(linhasDe(l.dados).slice(0, 4))),
    linhasDe(l.dados).length > 4 ? el("details", {}, el("summary", { class: "muted", style: "cursor:pointer;margin-bottom:.6rem" }, "Ver tudo"), el("dl", {}, pares(linhasDe(l.dados).slice(4)))) : null,
    el("select", {
      "aria-label": "Etapa",
      onchange: async (e) => {
        const { error } = await sb.from("leads").update({ etapa: e.target.value }).eq("id", l.id);
        if (error) return avisar(error.message, true);
        paginaLeads();
      },
    }, etapas.map(([id, r]) => el("option", { value: id, selected: l.etapa === id }, r))),
    l.conversa_id
      ? el("button", {
        class: "btn sec peq", style: "margin-top:.5rem;width:100%", onclick: () => {
          const c = st.conversas.find((x) => x.id === l.conversa_id);
          st.aba = "conversas";
          st.filtro = c?.status === "encerrada" ? "encerrada" : (c ? (c.status === "bot" ? "bot" : c.status) : "todas");
          desenhar();
          if (c) abrirConversa(c);
        },
      }, "Abrir conversa")
      : null);

  cont.replaceChildren(el("div", { class: "pagina" },
    el("h2", {}, { juridico: "Casos", geral: "Pedidos e contatos" }[segmento()] ?? "Funil de leads"),
    (data ?? []).length
      ? el("div", { class: "funil" }, etapas.map(([id, rotulo]) => {
        const itens = data.filter((l) => l.etapa === id || (id === "novo" && !etapas.some(([e]) => e === l.etapa)));
        return el("div", { class: "coluna" + (itens.length ? "" : " vazia") }, el("h3", {}, rotulo, el("span", {}, itens.length)), itens.map(card));
      }))
      : el("div", { class: "cartao vazio" }, { juridico: "Os casos aparecem aqui assim que a pessoa conta o assunto.", geral: "Os pedidos e contatos aparecem aqui conforme a assistente atende." }[segmento()] ?? "Os leads aparecem aqui conforme o atendimento avança.")));
}

// ---------------------------------------------------------------------
// Imóveis
// ---------------------------------------------------------------------
const moeda = (v) => v === null || v === undefined || v === "" ? "" : Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });

function linkWhatsApp(imovel) {
  const numero = (st.canais[0]?.numero_exibicao ?? "").replace(/\D/g, "");
  const msg = encodeURIComponent(`Olá! Tenho interesse no imóvel cód. ${imovel.codigo}`);
  return numero ? `https://wa.me/${numero}?text=${msg}` : null;
}

function paginaImoveis() {
  const cont = document.getElementById("conteudo");
  const copiar = async (i) => {
    const link = linkWhatsApp(i);
    if (!link) return avisar("Conecte um número de WhatsApp em Ajustes primeiro", true);
    await navigator.clipboard.writeText(link);
    avisar("Link copiado! Cole na bio, no post ou no story.");
  };
  cont.replaceChildren(el("div", { class: "pagina" },
    el("div", { class: "linha", style: "justify-content:space-between;margin-bottom:1rem" },
      el("h2", { style: "margin:0" }, "Imóveis"),
      el("button", { class: "btn", onclick: () => formImovel() }, ic("novo"), "Novo imóvel")),
    el("p", { class: "muted" }, "Quando o cliente manda “cód. 123” no WhatsApp, o robô responde na hora com a ficha e a foto. Use o botão de link para copiar o endereço pronto para o Instagram."),
    st.imoveis.length
      ? el("div", { class: "cartao", style: "overflow-x:auto" }, el("table", { class: "tabela" },
        el("thead", {}, el("tr", {}, ["Cód.", "Imóvel", ""].map((h) => el("th", {}, h)))),
        el("tbody", {}, st.imoveis.map((i) => el("tr", { class: i.ativo ? "" : "inativo" },
          el("td", {}, el("b", {}, i.codigo)),
          el("td", {}, i.titulo, el("div", { class: "muted" }, [i.tipo, i.bairro, i.cidade].filter(Boolean).join(" · ")), i.valor ? el("b", {}, moeda(i.valor), i.finalidade === "aluguel" ? "/mês" : "") : null),
          el("td", { style: "white-space:nowrap;text-align:right" },
            el("button", { class: "btn sec peq", title: "Copiar link do WhatsApp", "aria-label": "Copiar link do WhatsApp", onclick: () => copiar(i) }, ic("link")), " ",
            el("button", { class: "btn sec peq", onclick: () => formImovel(i) }, "Editar")))))))
      : el("div", { class: "cartao vazio" }, "Nenhum imóvel cadastrado ainda.")));
}

// Reduz a foto (máx. 1600px, JPEG) e envia para o Storage. Devolve o link público.
async function enviarFoto(arquivo) {
  const img = await createImageBitmap(arquivo);
  const escala = Math.min(1, 1600 / Math.max(img.width, img.height));
  const canvas = Object.assign(document.createElement("canvas"), {
    width: Math.round(img.width * escala), height: Math.round(img.height * escala),
  });
  canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((ok) => canvas.toBlob(ok, "image/jpeg", 0.85));
  const caminho = `${st.empresa.id}/${crypto.randomUUID()}.jpg`;
  const { error } = await sb.storage.from("imoveis").upload(caminho, blob, { contentType: "image/jpeg" });
  if (error) throw error;
  return sb.storage.from("imoveis").getPublicUrl(caminho).data.publicUrl;
}

function formImovel(i = {}) {
  const campos = {
    codigo: el("input", { value: i.codigo ?? "", required: true, placeholder: "123" }),
    titulo: el("input", { value: i.titulo ?? "", required: true, placeholder: "Casa 3 quartos no Tiradentes" }),
    finalidade: el("select", {}, el("option", { value: "venda", selected: i.finalidade !== "aluguel" }, "Venda"), el("option", { value: "aluguel", selected: i.finalidade === "aluguel" }, "Aluguel")),
    tipo: el("input", { value: i.tipo ?? "", placeholder: "Casa, Apartamento…" }),
    condicao: el("select", {}, el("option", { value: "" }, "—"),
      ...[["novo", "Novo / pronto"], ["usado", "Usado"], ["planta", "Na planta"]].map(([v, r]) => el("option", { value: v, selected: i.condicao === v }, r))),
    uf: el("input", { value: i.uf ?? "MS", maxlength: 2, placeholder: "MS", style: "text-transform:uppercase" }),
    bairro: el("input", { value: i.bairro ?? "" }),
    cidade: el("input", { value: i.cidade ?? "" }),
    valor: el("input", { type: "number", step: "1000", min: "0", value: i.valor ?? "" }),
    quartos: el("input", { type: "number", min: "0", value: i.quartos ?? "" }),
    area_m2: el("input", { type: "number", min: "0", step: "0.01", value: i.area_m2 ?? "" }),
    foto_url: el("input", { type: "url", value: i.foto_url ?? "", placeholder: "ou cole o link direto da imagem (.jpg/.png)" }),
    link: el("input", { type: "url", value: i.link ?? "", placeholder: "Link com mais fotos (post, site…)" }),
    descricao: el("textarea", { rows: 3 }, i.descricao ?? ""),
    ativo: el("select", {}, el("option", { value: "true", selected: i.ativo !== false }, "Disponível"), el("option", { value: "false", selected: i.ativo === false }, "Indisponível")),
  };
  const rot = { codigo: "Código", titulo: "Título", finalidade: "Finalidade", tipo: "Tipo", condicao: "Condição", uf: "UF", bairro: "Bairro", cidade: "Cidade", valor: "Valor (R$)", quartos: "Quartos", area_m2: "Área (m²)", foto_url: "Foto", link: "Link", descricao: "Descrição", ativo: "Situação" };
  const campo = (k) => el("div", { class: "campo" }, el("label", {}, rot[k]), campos[k]);
  const previa = el("img", { alt: "", style: "max-width:100%;max-height:180px;border-radius:10px;display:" + (i.foto_url ? "block" : "none") });
  if (i.foto_url) previa.src = i.foto_url;
  campos.foto_url.addEventListener("input", () => { previa.src = campos.foto_url.value; previa.style.display = campos.foto_url.value ? "block" : "none"; });
  const seletor = el("input", { type: "file", accept: "image/*", style: "display:none" });
  const btnFoto = el("button", { type: "button", class: "btn sec", onclick: () => seletor.click() }, "📷 Enviar foto do celular");
  seletor.addEventListener("change", async () => {
    const arq = seletor.files?.[0];
    if (!arq) return;
    btnFoto.disabled = true;
    btnFoto.textContent = "Enviando…";
    try {
      campos.foto_url.value = await enviarFoto(arq);
      campos.foto_url.dispatchEvent(new Event("input"));
      avisar("Foto enviada");
    } catch (e) {
      avisar("Não foi possível enviar a foto: " + (e.message || e), true);
    } finally {
      btnFoto.disabled = false;
      btnFoto.textContent = "📷 Enviar foto do celular";
      seletor.value = "";
    }
  });
  const blocoFoto = el("div", { class: "campo" }, el("label", {}, "Foto principal"), previa,
    el("div", { class: "linha" }, btnFoto, seletor), campos.foto_url);
  const form = el("form", {
    onsubmit: async (e) => {
      e.preventDefault();
      const num = (v) => (v === "" ? null : Number(v));
      const dados = {
        empresa_id: st.empresa.id,
        codigo: campos.codigo.value.trim(),
        titulo: campos.titulo.value.trim(),
        finalidade: campos.finalidade.value,
        tipo: campos.tipo.value.trim() || null,
        bairro: campos.bairro.value.trim() || null,
        cidade: campos.cidade.value.trim() || null,
        condicao: campos.condicao.value || null,
        uf: campos.uf.value.trim().toUpperCase() || null,
        valor: num(campos.valor.value),
        quartos: num(campos.quartos.value),
        area_m2: num(campos.area_m2.value),
        foto_url: campos.foto_url.value.trim() || null,
        link: campos.link.value.trim() || null,
        descricao: campos.descricao.value.trim() || null,
        ativo: campos.ativo.value === "true",
      };
      const q = i.id ? sb.from("imoveis").update(dados).eq("id", i.id) : sb.from("imoveis").insert(dados);
      const { error } = await q;
      if (error) return avisar(error.code === "23505" ? "Já existe um imóvel com esse código" : error.message, true);
      const { data } = await sb.from("imoveis").select("*").eq("empresa_id", st.empresa.id).order("codigo");
      st.imoveis = data ?? [];
      fechar();
      avisar("Imóvel salvo");
      paginaImoveis();
    },
  },
  el("div", { class: "grade2" }, campo("codigo"), campo("finalidade")),
  campo("titulo"),
  el("div", { class: "grade2" }, campo("tipo"), campo("condicao"), campo("valor"), campo("quartos"), campo("bairro"), campo("area_m2"), campo("cidade"), campo("uf")),
  blocoFoto, campo("link"), campo("descricao"), campo("ativo"),
  el("button", { class: "btn", type: "submit" }, "Salvar"));
  const fechar = modal(i.id ? `Editar imóvel ${i.codigo}` : "Novo imóvel", form);
}

// ---------------------------------------------------------------------
// Ajustes
// ---------------------------------------------------------------------
const linhaDeAjuste = ({ icone, titulo, detalhe, lado, abrir }) =>
  el(abrir ? "button" : "div", { class: "ajuste", onclick: abrir },
    el("span", { class: "quadro" }, ic(icone)),
    el("span", { class: "cresce" }, el("b", {}, titulo), detalhe ? el("small", {}, detalhe) : null),
    lado ?? null, abrir ? ic("seta") : null);
const grupo = (titulo, linhas) => el("section", { class: "grupo" }, el("h3", {}, titulo), el("div", { class: "caixa" }, linhas.filter(Boolean)));

function escolherEmpresa() {
  const fechar = modal("Suas empresas", el("div", {},
    el("div", { class: "caixa solta" }, st.empresas.map((e) => el("button", { class: "ajuste", "aria-current": e.id === st.empresa.id ? "true" : null, onclick: () => { fechar(); if (e.id !== st.empresa.id) trocarEmpresa(e.id); } },
      el("span", { class: "quadro" }, ic({ imobiliario: "casa", juridico: "casos" }[e.segmento] ?? "empresa")),
      el("span", { class: "cresce" }, el("b", {}, e.nome), el("small", {}, `${NEGOCIOS[e.segmento] ?? ""}, ${(PAPEIS[e.papel] ?? "").toLowerCase()}`)),
      e.id === st.empresa.id ? el("span", { class: "pill ok" }, "Aberta") : null))),
    el("button", { class: "btn sec largo", onclick: () => { fechar(); telaNovaEmpresa(true); } }, ic("novo"), "Cadastrar outra empresa")));
}

function conteudoDaConta() {
  return el("div", {},
    el("div", { class: "perfil" },
      el("span", { class: "conta grande", "aria-hidden": "true" }, (emailDaConta()[0] ?? "?").toUpperCase()),
      el("div", { class: "cresce" }, el("small", {}, "Você entrou com"), el("b", {}, emailDaConta()), el("small", {}, `${PAPEIS[papel()] ?? ""} de ${st.empresa.nome}`))),
    el("div", { class: "duplo" },
      el("button", { class: "btn sec", onclick: trocarSenha }, ic("cadeado"), "Trocar senha"),
      el("button", { class: "btn sec", onclick: () => confirm("Sair da sua conta neste aparelho?") && sb.auth.signOut() }, ic("sair"), "Sair")));
}

function trocarSenha() {
  const nova = el("input", { type: "password", autocomplete: "new-password", minlength: 8, required: true });
  const outra = el("input", { type: "password", autocomplete: "new-password", minlength: 8, required: true });
  const fechar = modal("Trocar senha", el("form", {
    onsubmit: async (e) => {
      e.preventDefault();
      if (nova.value !== outra.value) return avisar("As duas senhas precisam ser iguais.", true);
      const { error } = await sb.auth.updateUser({ password: nova.value });
      if (error) {
        return avisar(/different|same/i.test(error.message) ? "Use uma senha diferente da atual." : /reauth|recent|nonce/i.test(error.message) ? "Por segurança, saia, entre de novo e troque a senha." : "Não consegui trocar a senha. Tente de novo.", true);
      }
      fechar();
      avisar("Senha trocada");
    },
  },
  el("p", { class: "muted", style: "margin-top:0" }, "Vale para ", el("b", {}, emailDaConta()), "."),
  // Ajuda o gerenciador de senhas a guardar no login certo
  el("input", { type: "email", autocomplete: "username", value: emailDaConta(), hidden: true, readonly: true }),
  el("div", { class: "campo" }, el("label", {}, "Senha nova"), nova, el("span", { class: "dica" }, "Pelo menos 8 caracteres.")),
  el("div", { class: "campo" }, el("label", {}, "Repita a senha nova"), outra),
  el("button", { class: "btn largo", type: "submit" }, "Trocar senha")));
}

async function paginaConfig() {
  const cont = document.getElementById("conteudo");
  const { data: fluxos } = await sb.from("fluxos").select("*").eq("empresa_id", st.empresa.id).eq("gatilho", "padrao").order("criado_em").limit(1);
  if (st.aba !== "config") return;
  const ligados = (st.todosCanais ?? []).filter((c) => c.ativo), desligados = (st.todosCanais ?? []).filter((c) => !c.ativo);
  const canal = (c) => linhaDeAjuste({
    icone: c.tipo === "instagram" ? "camera" : "celular",
    titulo: c.tipo === "instagram" ? c.numero_exibicao ?? "Instagram" : formatarFone(c.numero_exibicao) === c.numero_exibicao ? formatarFone(String(c.numero_exibicao ?? "").replace(/\D/g, "")) || "WhatsApp" : formatarFone(c.numero_exibicao),
    detalhe: c.tipo === "instagram" ? "Instagram Direct" : "WhatsApp",
    lado: el("span", { class: "pill " + (c.ativo ? "ok" : "") }, c.ativo ? "Ligado" : "Desligado"),
    abrir: () => detalheDoCanal(c),
  });
  const ia = st.empresa.config?.ia;
  cont.replaceChildren(el("div", { class: "pagina" }, el("div", { class: "estreita ajustes" },
    el("h2", {}, "Ajustes"),
    el("section", { class: "grupo" }, el("div", { class: "caixa cheia" }, conteudoDaConta())),
    grupo("Empresa", [
      linhaDeAjuste({ icone: "empresa", titulo: st.empresa.nome, detalhe: NEGOCIOS[segmento()], abrir: nomeDaEmpresa }),
      linhaDeAjuste({ icone: "novo", titulo: "Trocar ou cadastrar empresa", detalhe: st.empresas.length > 1 ? `Você participa de ${st.empresas.length}` : null, abrir: escolherEmpresa }),
    ]),
    grupo("Canais", [
      ...ligados.map(canal),
      ehAdmin() && linhaDeAjuste({ icone: "novo", titulo: ligados.some((c) => c.tipo !== "instagram") ? "Conectar outro número" : "Conectar WhatsApp", detalhe: ligados.length ? null : "Nenhum número ligado ainda", abrir: conectarNumero }),
      desligados.length && el("details", { class: "desligados" }, el("summary", {}, `Desligados (${desligados.length})`), desligados.map(canal)),
    ]),
    grupo("Atendimento", [
      linhaDeAjuste({ icone: "assistente", titulo: ia?.nome || "Assistente", detalhe: "Como responde, quem comanda, horários e avisos", abrir: () => { st.aba = "assistente"; desenhar(); } }),
      linhaDeAjuste({ icone: "raio", titulo: "Respostas rápidas", detalhe: st.respostas.length ? `${st.respostas.length} ${st.respostas.length === 1 ? "salva" : "salvas"}` : "Textos prontos para usar na conversa", abrir: abrirRespostas }),
      linhaDeAjuste({ icone: "roteiro", titulo: "Roteiro de botões", detalhe: fluxos?.[0] ? "Personalizado" : "Padrão. Atende quando a assistente está desligada", abrir: () => abrirRoteiro(fluxos?.[0]) }),
    ]),
    el("p", { class: "rodape" }, "Cotidiana Atende, um sistema da ", el("a", { href: "https://cotidianasolucoes.com.br", target: "_blank", rel: "noopener" }, "Cotidiana Soluções"), ". ",
      el("a", { href: "https://wa.me/5567998782528", target: "_blank", rel: "noopener" }, "Pedir ajuda")))));
}

function nomeDaEmpresa() {
  const nome = el("input", { value: st.empresa.nome, maxlength: 80, required: true, disabled: !ehAdmin() });
  const fechar = modal("Empresa", el("form", {
    onsubmit: async (e) => {
      e.preventDefault();
      const novo = nome.value.trim();
      if (!novo) return;
      // Lê na hora: a assistente pode ter sido configurada em outra tela
      const { data: atual, error: falhou } = await sb.from("empresas").select("config").eq("id", st.empresa.id).single();
      if (falhou) return avisar("Não consegui salvar.", true);
      const config = { ...(atual?.config ?? {}) };
      delete config.nome_exibicao; // o nome da empresa passa a valer também no roteiro de botões
      const { data, error } = await sb.from("empresas").update({ nome: novo, config }).eq("id", st.empresa.id).select("id");
      if (error || !data?.length) return avisar("Não consegui salvar.", true);
      Object.assign(st.empresa, { nome: novo, config });
      fechar();
      avisar("Salvo");
      desenhar();
    },
  },
  el("div", { class: "campo" }, el("label", {}, "Nome"), nome, el("span", { class: "dica" }, "É o nome que aparece para o cliente nas mensagens.")),
  el("div", { class: "campo" }, el("label", {}, "Tipo de negócio"), el("p", { style: "margin:0" }, NEGOCIOS[segmento()])),
  ehAdmin() ? el("button", { class: "btn largo", type: "submit" }, "Salvar") : null));
}

function detalheDoCanal(c) {
  const insta = c.tipo === "instagram";
  modal(insta ? "Instagram" : "WhatsApp", el("div", {},
    el("dl", { class: "ficha" }, [
      [insta ? "Perfil" : "Número", insta ? c.numero_exibicao : formatarFone(String(c.numero_exibicao ?? "").replace(/\D/g, ""))],
      ["Nome na Meta", c.nome], ["Situação", c.ativo ? "Ligado" : "Desligado"], ["Código na Meta", c.phone_number_id],
    ].filter(([, v]) => v).map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v)))),
    c.erro ? el("p", { class: "nota erro" }, c.erro) : null,
    !insta ? el("div", { class: c.ativo ? "duplo" : "" },
      c.ativo ? el("a", { class: "btn", href: `https://wa.me/${String(c.numero_exibicao ?? "").replace(/\D/g, "")}`, target: "_blank", rel: "noopener" }, "Testar") : null,
      el("a", { class: "btn sec", href: "https://business.facebook.com/latest/whatsapp_manager/phone_numbers", target: "_blank", rel: "noopener" }, "Ver na Meta")) : null));
}

function conectarNumero() {
  const pnid = el("input", { inputmode: "numeric", required: true }), waba = el("input", { inputmode: "numeric", required: true }), token = el("input", { type: "password", autocomplete: "off", required: true });
  const campo = (r, x, dica) => el("div", { class: "campo" }, el("label", {}, r), x, dica ? el("span", { class: "dica" }, dica) : null);
  const botao = el("button", { class: "btn largo", type: "submit" }, "Conectar");
  const fechar = modal("Conectar WhatsApp", el("form", {
    onsubmit: async (e) => {
      e.preventDefault();
      botao.disabled = true;
      const { data, error } = await sb.functions.invoke("configurar-canal", {
        body: { empresa_id: st.empresa.id, phone_number_id: pnid.value.trim(), waba_id: waba.value.trim(), access_token: token.value.trim() },
      });
      botao.disabled = false;
      if (error) return avisar(await erroDaFuncao(error), true);
      const { data: todos } = await sb.from("canais_whatsapp").select("*").eq("empresa_id", st.empresa.id);
      st.todosCanais = todos ?? [data.canal];
      st.canais = st.todosCanais.filter((c) => c.tipo !== "instagram");
      fechar();
      avisar(data.token_expira_em ? `Número conectado! O acesso vale até ${new Date(data.token_expira_em).toLocaleDateString("pt-BR")}.` : "Número conectado!");
      paginaConfig();
    },
  },
  el("p", { class: "muted", style: "margin-top:0" }, "Copie os três dados do ", el("a", { href: "https://developers.facebook.com/apps/", target: "_blank", rel: "noopener" }, "painel da Meta"), ", em WhatsApp › Configuração da API."),
  campo("Identificação do número", pnid, "Na Meta: Phone number ID"), campo("Identificação da conta", waba, "Na Meta: WhatsApp Business Account ID"), campo("Token de acesso", token), botao));
}

async function abrirRoteiro(atual) {
  const modelos = await fetch("modelos.json").then((r) => r.json());
  const padrao = JSON.stringify(modelos[segmento()] ?? modelos.geral, null, 2);
  const editor = el("textarea", { class: "codigo", spellcheck: "false", "aria-label": "Código do roteiro" }, atual?.definicao ? JSON.stringify(atual.definicao, null, 2) : padrao);
  const status = el("p", { class: "nota erro", hidden: true });
  const ler = () => {
    let erros;
    let f = null;
    try { f = JSON.parse(editor.value); erros = validarFluxo(f); } catch (e) { erros = ["O código está com erro: " + e.message]; }
    status.hidden = !erros.length;
    status.textContent = erros.join(" ");
    return erros.length ? null : f;
  };
  const fechar = modal("Roteiro de botões", el("div", {},
    el("p", { class: "muted", style: "margin-top:0" }, "Atende quando a assistente está desligada ou fora do ar. Converse com ele antes de mudar."),
    el("button", { class: "btn largo", onclick: () => { const f = ler(); if (f) simular(f); } }, "Testar o roteiro"),
    el("details", { class: "avancado" }, el("summary", {}, "Editar o código (avançado)"),
      el("p", { class: "muted" }, "Cada passo é uma mensagem, pergunta, botões (até 3) ou lista (até 10). Use {{nome}} e {{empresa}} nos textos."),
      editor, status,
      el("div", { class: "duplo" },
        el("button", { class: "btn sec", onclick: () => { editor.value = padrao; avisar("Padrão carregado. Falta salvar."); } }, "Voltar ao padrão"),
        el("button", {
          class: "btn", disabled: !ehAdmin(), onclick: async () => {
            const definicao = ler();
            if (!definicao) return;
            const { error } = await (atual ? sb.from("fluxos").update({ definicao }).eq("id", atual.id) : sb.from("fluxos").insert({ empresa_id: st.empresa.id, nome: "Principal", gatilho: "padrao", definicao }));
            if (error) return avisar("Não consegui salvar.", true);
            fechar();
            avisar("Roteiro salvo. Vale para as próximas conversas.");
            paginaConfig();
          },
        }, "Salvar")))));
}

function simular(fluxo) {
  const area = el("div", { class: "simulador" });
  const entrada = el("input", { placeholder: "Responda como se fosse o cliente…" });
  const vars = { nome: "Ana", nome_virgula: ", Ana", empresa: st.empresa.config?.nome_exibicao || st.empresa.nome };
  let estado = null;
  let finalizado = false;

  const mostrar = (r) => {
    for (const s of r.saidas) {
      const b = el("div", { class: "bolha bot" }, s.texto);
      if (s.tipo !== "texto") {
        b.append(el("div", { class: "opcoes-bot" }, s.opcoes.map((o) => el("button", { onclick: () => enviar({ id_opcao: o.id, texto: o.titulo }) }, o.titulo))));
      }
      area.append(b);
    }
    for (const e of r.efeitos) {
      const txt = e.tipo === "criar_lead" ? `📋 Lead criado: ${Object.entries(e.dados).filter(([k]) => !["nome_virgula", "empresa"].includes(k)).map(([k, v]) => `${k}=${v}`).join(", ")}`
        : e.tipo === "transferir" ? "👤 Conversa vai para a fila do atendente"
        : e.tipo === "encerrar" ? "🔚 Conversa encerrada" : `🏷 Etiqueta: ${e.valor}`;
      area.append(el("div", { class: "separador" }, txt));
    }
    estado = r.estado;
    finalizado = r.finalizado;
    area.scrollTop = area.scrollHeight;
  };
  const enviar = (ent) => {
    if (finalizado) return avisar("O robô já terminou. Clique em Recomeçar.");
    area.append(el("div", { class: "bolha saida" }, ent.texto));
    try { mostrar(responder(fluxo, estado, ent)); } catch (e) { avisar(e.message, true); }
  };
  const recomecar = () => { area.replaceChildren(); try { mostrar(iniciar(fluxo, { ...vars })); } catch (e) { avisar(e.message, true); } };

  modal("Testar roteiro", el("div", {},
    area,
    el("form", { class: "linha", style: "flex-wrap:nowrap", onsubmit: (e) => { e.preventDefault(); if (entrada.value.trim()) { enviar({ texto: entrada.value.trim() }); entrada.value = ""; } } },
      entrada, el("button", { class: "btn", type: "submit" }, "Enviar")),
    el("button", { class: "btn sec peq", style: "margin-top:.6rem", onclick: recomecar }, "Recomeçar")));
  recomecar();
}

function abrirRespostas() {
  const corpo = el("div");
  const recarregar = async () => {
    const { data } = await sb.from("respostas_rapidas").select("*").eq("empresa_id", st.empresa.id).order("atalho");
    st.respostas = data ?? [];
    mostrar();
  };
  const mostrar = () => {
    const atalho = el("input", { placeholder: "Ex.: endereco", maxlength: 30, required: true }), texto = el("textarea", { rows: 3, placeholder: "O texto que vai para o cliente", required: true });
    corpo.replaceChildren(
      el("p", { class: "muted", style: "margin-top:0" }, "Na conversa, digite / e o atalho para usar o texto."),
      ...st.respostas.map((r) => el("div", { class: "item" }, el("div", {}, el("b", {}, "/" + r.atalho), el("div", { class: "muted" }, r.texto)),
        el("button", { class: "btn sec peq", onclick: async () => { if (!confirm(`Excluir /${r.atalho}?`)) return; await sb.from("respostas_rapidas").delete().eq("id", r.id); recarregar(); } }, "Excluir"))),
      el("form", {
        class: "novo-item", onsubmit: async (e) => {
          e.preventDefault();
          const { error } = await sb.from("respostas_rapidas").insert({ empresa_id: st.empresa.id, atalho: atalho.value.trim().replace(/^\//, "").replace(/\s+/g, "-"), texto: texto.value.trim() });
          if (error) return avisar(error.code === "23505" ? "Esse atalho já existe" : "Não consegui salvar.", true);
          recarregar();
        },
      }, el("div", { class: "campo" }, el("label", {}, "Atalho"), atalho), el("div", { class: "campo" }, el("label", {}, "Texto"), texto), el("button", { class: "btn largo", type: "submit" }, "Adicionar")));
  };
  mostrar();
  modal("Respostas rápidas", corpo, () => st.aba === "config" && paginaConfig());
}

// ---------------------------------------------------------------------
// Assistente, agenda e avisos
// ---------------------------------------------------------------------
async function abrirConversaDoContato(contatoId) {
  const c = st.conversas.find((x) => x.contato_id === contatoId && x.status !== "encerrada") ?? st.conversas.find((x) => x.contato_id === contatoId);
  if (!c) return avisar("Não há conversa com essa pessoa.", true);
  st.aba = "conversas";
  st.filtro = c.status === "encerrada" ? "encerrada" : "todas";
  desenhar();
  await abrirConversa(c);
}
async function abrirCliente(id) {
  if (!id || !st.empresa) return;
  const { data } = await sb.from("crm_clientes").select("contato_id").eq("id", id).maybeSingle();
  if (data?.contato_id) await abrirConversaDoContato(data.contato_id);
}
const assistente = criarAssistente({ sb, st, el, avisar, modal, erroDaFuncao, segmento, papel, ehAdmin, abrirConversaDoContato, formatarFone });
navigator.serviceWorker?.addEventListener("message", (e) => abrirCliente(e.data?.cliente));

await inicio();
const doAviso = new URLSearchParams(location.search).get("cliente");
if (doAviso) {
  history.replaceState(null, "", "/");
  abrirCliente(doAviso);
}
