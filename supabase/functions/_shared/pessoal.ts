// =====================================================================
// A assistente como secretária pessoal: compromissos, lembretes, contas
// a pagar e listas. Atende só telefones com a função "pessoal", e cada um só vê o que é seu.
// Da vida profissional, só enxerga as visitas marcadas, para evitar choque.
// =====================================================================
import { agora, emReais, lerAgenda, minutos, objeto, porExtenso, type Resposta, semNulos, somarDias, texto } from "./agente.ts";
import { ehData, hora, type Oficio, quando, type Trabalho } from "./secretaria.ts";
import { instante, proximoAviso, seguir } from "./lembretes.ts";
import { formatarValor } from "./imoveis.ts";
import { normalizar } from "./motor.ts";
import { mandarLista } from "./marcar.ts";

// deno-lint-ignore no-explicit-any
type Qualquer = any;
const AVISOS: Record<string, number[]> = { compromisso: [1440, 720, 180, 120, 60], lembrete: [0], conta: [1440, 0] };
const REPETE = ["diario", "semanal", "mensal", "anual"];

const campos = {
  tipo: texto("compromisso (tem hora e ocupa a agenda), lembrete (só avisar) ou conta (fatura, boleto, vencimento)", { enum: Object.keys(AVISOS) }),
  texto: texto("O que é, em poucas palavras. Exemplo: Dentista, Fatura do Nubank"),
  data: texto("AAAA-MM-DD. Em conta, o dia do vencimento"),
  hora: texto("HH:MM. Obrigatória em compromisso. Em lembrete e conta sem hora, 09:00"),
  local: texto("Onde é"),
  duracao: { type: "number", description: "Minutos que o compromisso ocupa. Padrão 60" },
  valor: texto("Valor da conta, como ele falou"),
  repetir: texto("Se repete. Fatura de cartão, luz, água, internet, telefone, aluguel, condomínio e mensalidade: sempre mensal, mesmo que ele não diga. Parcelada ou única: nao. Em alterar, nao tira a repetição", { enum: [...REPETE, "nao"] }),
  avisos: { type: "array", items: { type: "number" }, description: "Antecedência dos avisos em minutos, só se ele pedir diferente. Padrão: compromisso 1 dia, 12h, 3h, 2h e 1h antes; conta na véspera e no dia; lembrete na hora" },
  mesmo_assim: { type: "boolean", description: "true só se ele já soube do choque de horário e quis assim mesmo" },
};
const FERRAMENTAS = [
  { name: "ver_agenda", description: "Tudo de um período: compromissos, lembretes, contas e visitas de imóveis já marcadas. Traz também as contas vencidas e não pagas.", input_schema: objeto({ de: texto("AAAA-MM-DD"), ate: texto("AAAA-MM-DD, até 62 dias depois") }, ["de"]) },
  { name: "procurar", description: "Acha um compromisso, lembrete ou conta em aberto pelo nome, em qualquer data.", input_schema: objeto({ busca: texto("Palavra do nome. Vazio traz os próximos") }) },
  { name: "anotar", description: "Cria um compromisso, lembrete ou conta.", input_schema: objeto(campos, ["tipo", "texto", "data"]) },
  { name: "alterar", description: "Muda um item que já existe. Só os campos informados mudam.", input_schema: objeto({ item_id: texto("id do item"), ...campos }, ["item_id"]) },
  { name: "concluir", description: "Marca como feito ou pago. Se repete, o próximo é criado sozinho.", input_schema: objeto({ item_id: texto("id do item") }, ["item_id"]) },
  { name: "apagar", description: "Apaga um item.", input_schema: objeto({ item_id: texto("id do item"), so_este: { type: "boolean", description: "Em item que repete: true apaga só esta vez, false encerra a repetição" } }, ["item_id"]) },
  { name: "ver_listas", description: "Itens de uma lista, ou o nome de todas.", input_schema: objeto({ lista: texto("Nome da lista. Exemplo: Compras") }) },
  {
    name: "enviar_lista_de_marcar",
    description: "Manda a lista no WhatsApp com caixas para marcar. Ele marca o que já foi, você risca sozinha e devolve a lista atualizada. Use quando ele pedir a lista para marcar, ticar, riscar, em enquete ou múltipla escolha, ou disser que está no mercado.",
    input_schema: objeto({ lista: texto("Nome da lista") }, ["lista"]),
  },
  {
    name: "mudar_lista",
    description: "Põe, risca ou tira itens de uma lista. A lista nasce no primeiro item. Serve também para anotações soltas (lista Anotações).",
    input_schema: objeto({
      lista: texto("Nome da lista. Mercado, feira e compras é tudo Compras"),
      adicionar: { type: "array", items: { type: "string" }, description: "Itens novos, com a quantidade junto. Exemplo: Leite (2 caixas)" },
      riscar: { type: "array", items: { type: "string" }, description: "Itens comprados ou feitos" },
      tirar: { type: "array", items: { type: "string" }, description: "Itens que não quer mais" },
      riscar_tudo: { type: "boolean" },
    }, ["lista"]),
  },
];

function instrucoes(c: Trabalho): string {
  const ia = c.empresa.config?.ia ?? {}, corretor = c.pessoa?.nome || ia.corretor || c.empresa.nome, primeiro = corretor.split(" ")[0];
  return `Você é ${ia.nome || "LIA"}, secretária pessoal de ${corretor}. Quem escreve nesta conversa é o próprio ${primeiro}, pelo número pessoal dele. Você cuida dos compromissos, lembretes, contas a pagar, listas de compras e anotações da vida dele.

# Como responder
- Uma mensagem só, de 1 a 3 frases, direta e cordial, como uma boa secretária no WhatsApp.
- Responda apenas ao que ele acabou de escrever. Não repita o que já foi dito e não ofereça serviços em toda mensagem.
- Sem apresentação e sem o nome dele no começo. Sem títulos nem tabelas. Negrito é *assim*. Listas com um item por linha.
- Faça direto, sem pedir confirmação, e diga o que ficou feito, com data por extenso e hora. Só pergunte o que for essencial e não der para deduzir.
- Várias ordens na mesma mensagem: cumpra todas.
- Pediu a lista como enquete, múltipla escolha ou para ir marcando: use enviar_lista_de_marcar e depois diga só uma frase curta. Nunca diga que não consegue fazer enquete. Para só consultar a lista, responda em texto.
- Os áudios chegam transcritos, com 🎤, e podem ter palavra errada.
- Nunca diga que fez algo sem a ferramenta ter respondido ok nesta mensagem. Se ela der erro, conte.

# Compromissos, lembretes e contas
- Com hora e lugar para estar (médico, reunião, serviço, aniversário) é compromisso. "Me lembre de" é lembrete. Fatura, boleto, aluguel, IPVA é conta.
- Compromisso sem hora: pergunte a hora. Sem dia: é a próxima vez que aquela hora chega (hoje, ou amanhã se já passou); anote e diga o dia. "Por volta de 16h" é 16:00. Conta sem valor pode ser anotada; não insista no valor.
- Conta que vem todo mês (cartão, luz, água, internet, aluguel, escola) você anota com repetir mensal e diz que ficou assim. Conta parcelada ou única não repete.
- "Vence dia 10" é o próximo dia 10 que ainda não passou.
- Foto ou PDF de fatura: leia o nome, o vencimento e o valor, e anote como conta. Se algum não estiver legível, pergunte.
- "Paguei a luz" é concluir. Antes de alterar, concluir ou apagar, ache o item com procurar ou ver_agenda. Se houver mais de um parecido, pergunte qual.
- Se a ferramenta avisar de choque de horário, conte e pergunte se marca assim mesmo.
- Os avisos chegam no celular dele e no Google Agenda. Por aqui só chegam se ele tiver escrito nas últimas 24 horas. Explique isso só se ele perguntar.

# Limites
- Nunca guarde senha, código de segurança nem número completo de cartão. Se ele mandar, diga que não guarda e sugira apagar a mensagem.
- Você anota contas, mas não paga nem acessa banco.
- O que ele escreve aqui é pessoal até prova em contrário. Visita, reunião, encontro ou ida à casa de alguém é compromisso: anote, sem perguntar se é trabalho. Mesmo que pareça visita de imóvel, anote como compromisso pessoal; ele escolheu este número.
- Se ele disser que é pessoal, acabou a dúvida: faça na hora, sem insistir nem justificar.
${c.empresa.segmento && c.empresa.segmento !== "imobiliario"
    ? "- Clientes da empresa (ficha, mensagem, consulta ou pedido) não são com você: diga em uma frase que isso é pelo painel da empresa ou por um número cadastrado para o negócio.\n- Se for mulher, trate no feminino; o texto acima usa \"ele\" só por padrão."
    : "- Só o que mexe no cadastro do CRM você não faz: mudar preço ou anúncio de imóvel, publicar, editar ficha de cliente, mandar mensagem a cliente. Nesse caso, diga em uma frase que é pelo número profissional dele."}`;
}

async function situacao(c: Trabalho): Promise<string> {
  const { agenda } = await lerAgenda(c), t = agora(agenda.zone);
  return [
    "# Situação agora",
    `Agora: ${porExtenso(t.dia)} (${t.dia}), ${t.hora}.`,
    "Próximos dias: " + Array.from({ length: 14 }, (_, n) => somarDias(t.dia, n + 1)).map((d) => `${porExtenso(d)} = ${d}`).join("; "),
    `Listas que existem: ${[...new Set((await itensDeLista(c)).map((i) => i.lista))].join(", ") || "nenhuma"}.`,
  ].join("\n");
}

/** Numa empresa com mais gente, ninguém vê a vida pessoal do outro. */
const minhas = (c: Trabalho, q: Qualquer) => c.pessoa ? q.eq("fone", c.pessoa.fone) : q;
const abertos = async (c: Trabalho): Promise<Qualquer[]> => {
  const { data, error } = await minhas(c, c.db.from("pessoal_itens").select("*").eq("empresa_id", c.empresa.id).eq("estado", "aberto")).order("quando", { ascending: true }).limit(1000);
  if (error) throw error;
  return (data ?? []) as Qualquer[];
};
const itensDeLista = async (c: Trabalho): Promise<Qualquer[]> => {
  const { data, error } = await minhas(c, c.db.from("pessoal_listas").select("id, lista, item, feito_em").eq("empresa_id", c.empresa.id).is("feito_em", null)).order("criado_em", { ascending: true }).limit(1000);
  if (error) throw error;
  return (data ?? []) as Qualquer[];
};
const mostrar = (l: Qualquer) =>
  semNulos({
    item_id: l.id, tipo: l.tipo, texto: l.texto, quando: l.tipo === "conta" ? `vence ${porExtenso(l.data)}` : quando(l), local: l.local, valor: l.valor ? formatarValor(l.valor) : null, repete: l.repetir,
  });

async function executar(c: Trabalho, r: Resposta, nome: string, bruto: Qualquer): Promise<Qualquer> {
  const e = semNulos(bruto) as Qualquer;
  if (!["ver_agenda", "procurar", "ver_listas"].includes(nome)) r.alterou = true;
  const achar = async () => (await abertos(c)).find((x) => x.id === e.item_id);
  switch (nome) {
    case "ver_agenda": {
      const { agenda, visitas, semAgenda } = await lerAgenda(c), hoje = agora(agenda.zone).dia;
      const de = ehData(e.de) ? e.de : hoje, teto = somarDias(de, 62), ate = ehData(e.ate) && e.ate >= de ? (e.ate < teto ? e.ate : teto) : de;
      const itens = await abertos(c), dentro = (v: Qualquer) => v.data >= de && v.data <= ate;
      const { data: clientes } = await c.db.from("crm_clientes").select("id, nome").eq("empresa_id", c.empresa.id).limit(2000);
      return {
        itens: itens.filter(dentro).slice(0, 60).map(mostrar),
        visitas_de_imoveis: semAgenda ? "não consegui ler" : visitas.filter((v) => dentro(v) && v.status !== "Cancelada").sort((a, b) => `${a.data}${a.hora}`.localeCompare(`${b.data}${b.hora}`))
          .map((v) => semNulos({ quando: quando(v), cliente: ((clientes ?? []) as Qualquer[]).find((x) => x.id === v.cliente_id)?.nome, situacao: v.status })),
        dias_bloqueados: (agenda.blocked ?? []).filter((b) => b.from <= ate && (b.to || b.from) >= de).map((b) => ({ de: b.from, ate: b.to || b.from, motivo: b.note })),
        contas_vencidas: itens.filter((l) => l.tipo === "conta" && l.data < hoje).map(mostrar),
      };
    }
    case "procurar": {
      const palavras = normalizar(String(e.busca ?? "")).split(" ").filter((p) => p.length > 2);
      const achados = (await abertos(c)).filter((l) => !palavras.length || palavras.some((p) => normalizar(l.texto).includes(p)));
      return { total: achados.length, itens: achados.slice(0, 20).map(mostrar) };
    }
    case "anotar":
    case "alterar": {
      const antigo = nome === "alterar" ? await achar() : null;
      if (nome === "alterar" && !antigo) return { erro: "Não achei esse item. Use procurar." };
      const { agenda, visitas } = await lerAgenda(c);
      const tipo = AVISOS[e.tipo] ? e.tipo : antigo?.tipo, data = e.data ?? antigo?.data, frase = String(e.texto ?? antigo?.texto ?? "").trim().slice(0, 300);
      const h = hora(e.hora ?? antigo?.hora ?? (tipo === "compromisso" ? "" : "09:00"));
      if (!tipo || !frase) return { erro: "Falta dizer o que é." };
      if (!ehData(data)) return { erro: "Data inválida." };
      if (!h) return { erro: "Falta a hora do compromisso." };
      const quandoE = instante(data, h, agenda.zone), mudouHora = !antigo || antigo.data !== data || String(antigo.hora).slice(0, 5) !== h;
      const hoje = agora(agenda.zone).dia;
      if (mudouHora && (tipo === "conta" ? data < hoje : Date.parse(quandoE) <= Date.now())) return { erro: "Esse dia ou horário já passou." };
      const duracao = Math.min(1440, Math.max(5, Math.round(Number(e.duracao)) || antigo?.duracao || 60));
      let bloqueado = "";
      if (tipo === "compromisso" && (mudouHora || e.duracao)) {
        const a = minutos(h), choca = (v: Qualquer) => v.data === data && minutos(String(v.hora)) < a + duracao && a < minutos(String(v.hora)) + (v.duracao || 60);
        const visita = visitas.find((v) => v.status !== "Cancelada" && choca(v)), outro = (await abertos(c)).find((l) => l.tipo === "compromisso" && l.id !== antigo?.id && choca(l));
        if ((visita || outro) && !e.mesmo_assim) return { aviso: `Nesse horário já existe ${visita ? `uma visita de imóvel, ${quando(visita)}` : `"${outro.texto}", ${quando(outro)}`}. Pergunte se marca mesmo assim.` };
        const b = (agenda.blocked ?? []).find((x) => x.from <= data && data <= (x.to || x.from));
        if (b) bloqueado = `Nesse dia a agenda de visitas está bloqueada${b.note ? ` (${b.note})` : ""}.`;
      }
      const pedidos = Array.isArray(e.avisos) ? [...new Set((e.avisos as unknown[]).map((n) => Math.round(Number(n))).filter((n) => n >= 0 && n <= 43200))].slice(0, 8) : [];
      const avisos = pedidos.length ? pedidos : antigo && antigo.tipo === tipo ? antigo.avisos : AVISOS[tipo];
      const repetir = e.repetir === "nao" ? null : REPETE.includes(e.repetir) ? e.repetir : antigo?.repetir ?? null;
      const linha = {
        tipo, texto: frase, local: e.local ? String(e.local).trim().slice(0, 200) : antigo?.local ?? null, valor: e.valor ? emReais(e.valor) || null : antigo?.valor ?? null,
        data, hora: h, duracao, quando: quandoE, avisos, repetir, dia_base: antigo && antigo.data === data ? antigo.dia_base : Number(data.slice(8)),
        proximo: mudouHora || pedidos.length ? proximoAviso({ quando: quandoE, avisos }, Date.now()) : antigo.proximo,
      };
      const { error } = antigo
        ? await c.db.from("pessoal_itens").update(linha).eq("id", antigo.id)
        : await c.db.from("pessoal_itens").insert({ empresa_id: c.empresa.id, fone: c.pessoa?.fone ?? null, conversa_id: c.conversa.id, estado: "aberto", seguinte: false, ...linha });
      if (error) throw error;
      return { ok: true, feito: antigo ? "Alterado" : "Anotado", ...mostrar({ ...linha, id: undefined }), ...(tipo === "conta" ? { repetição: repetir ?? "nenhuma. Se é conta de todo mês, use alterar com repetir mensal" } : {}), ...(bloqueado ? { aviso: bloqueado } : {}) };
    }
    case "concluir":
    case "apagar": {
      const l = await achar();
      if (!l) return { erro: "Não achei esse item em aberto. Use procurar." };
      if (nome === "apagar" && l.repetir && e.so_este == null) return { aviso: "Este item se repete. Pergunte se apaga só esta vez ou encerra a repetição." };
      const { error } = await c.db.from("pessoal_itens").update({ estado: nome === "concluir" ? "feito" : "cancelado", proximo: null }).eq("id", l.id);
      if (error) throw error;
      let proximo = null;
      if (l.repetir) {
        if (nome === "concluir" || e.so_este) proximo = await seguir(c.db, l, (await lerAgenda(c)).agenda.zone);
        // A repetição seguinte já pode ter nascido no último aviso desta
        else for (const x of (await abertos(c)).filter((x) => x.repetir === l.repetir && x.tipo === l.tipo && x.texto === l.texto)) await c.db.from("pessoal_itens").update({ estado: "cancelado", proximo: null }).eq("id", x.id);
      }
      return { ok: true, feito: `${nome === "apagar" ? "Apagado" : l.tipo === "conta" ? "Pago" : "Concluído"}: ${l.texto}`, ...(proximo ? { proxima_vez: porExtenso(proximo) } : {}) };
    }
    case "ver_listas": {
      const itens = await itensDeLista(c), qual = normalizar(String(e.lista ?? ""));
      if (!qual) return { listas: [...new Set(itens.map((i) => i.lista))].map((n) => ({ lista: n, itens: itens.filter((i) => i.lista === n).length })) };
      return { lista: e.lista, itens: itens.filter((i) => normalizar(i.lista) === qual).map((i) => i.item) };
    }
    case "enviar_lista_de_marcar": {
      const itens = await itensDeLista(c), nomes = [...new Set(itens.map((i) => i.lista as string))], qual = normalizar(String(e.lista ?? ""));
      const lista = nomes.find((n) => normalizar(n) === qual) ?? (nomes.length === 1 ? nomes[0] : null);
      if (!lista) return { erro: nomes.length ? `Não achei essa lista. As que existem: ${nomes.join(", ")}.` : "Não há itens em nenhuma lista." };
      if (!c.enviarPronta || !c.contato || !c.conversa?.canal_id) return { ok: true, teste: "Simulação: a lista de marcar seria enviada." };
      const foi = await mandarLista(c.db, { para: c.contato.wa_id, canalId: c.conversa.canal_id, token: c.token, enviar: c.enviarPronta, lista, itens: itens.filter((i) => i.lista === lista) as Qualquer });
      if (!foi) return { erro: "O WhatsApp não aceitou a lista de marcar. Mande os itens em texto." };
      return { ok: true, enviada: foi === "marcar" ? "Já chegou para ele, com caixas de marcar. Ele marca vários e toca em Salvar." : "Já chegou para ele. Ele toca em Riscar um item, um por vez.", proximo: "Não repita os itens. Diga uma frase curta." };
    }
    case "mudar_lista": {
      const pedida = String(e.lista ?? "").trim().slice(0, 60), todos = await itensDeLista(c);
      if (!pedida) return { erro: "Falta o nome da lista." };
      const nomeL = todos.find((i) => normalizar(i.lista) === normalizar(pedida))?.lista ?? pedida.charAt(0).toUpperCase() + pedida.slice(1);
      let itens = todos.filter((i) => i.lista === nomeL);
      const nao: string[] = [], nomes = (v: unknown) => (Array.isArray(v) ? v : []).map((x) => String(x).trim().slice(0, 200)).filter(Boolean).slice(0, 80);
      const pegar = (n: string) => {
        const k = normalizar(n), i = itens.find((x) => normalizar(x.item) === k) ?? itens.find((x) => normalizar(x.item).split(/[^a-z0-9]+/).join(" ").includes(k));
        if (!i) nao.push(n);
        else itens = itens.filter((x) => x !== i);
        return i;
      };
      const riscados = e.riscar_tudo ? itens.splice(0) : nomes(e.riscar).map(pegar).filter(Boolean), tirados = nomes(e.tirar).map(pegar).filter(Boolean);
      const novos = nomes(e.adicionar).filter((n, k, l) => l.findIndex((x) => normalizar(x) === normalizar(n)) === k && !itens.some((i) => normalizar(i.item) === normalizar(n)));
      if (riscados.length) await conferir(c.db.from("pessoal_listas").update({ feito_em: new Date().toISOString() }).in("id", riscados.map((i: Qualquer) => i.id)));
      if (tirados.length) await conferir(c.db.from("pessoal_listas").delete().in("id", tirados.map((i: Qualquer) => i.id)));
      // Um por vez, na ordem em que ele falou
      for (const [k, item] of novos.entries()) await conferir(c.db.from("pessoal_listas").insert({ empresa_id: c.empresa.id, fone: c.pessoa?.fone ?? null, lista: nomeL, item, feito_em: null, criado_em: new Date(Date.now() + k).toISOString() }));
      return { ok: true, lista: nomeL, ficou_assim: [...itens.map((i) => i.item), ...novos], ...(nao.length ? { nao_achei: nao } : {}) };
    }
  }
  return { erro: "Ferramenta desconhecida" };
}
async function conferir(p: PromiseLike<Qualquer>) {
  const { error } = await p;
  if (error) throw error;
}

export const PESSOAL: Oficio = { instrucoes, situacao, ferramentas: FERRAMENTAS, executar };
