// O que as assistentes de qualquer segmento fazem do mesmo jeito: anotar, marcar, perguntar à equipe e passar a conversa.
import { agora, type Contexto, dadosDoLead, executar as base, ficha, horariosLivres, juntarExtra, lerAgenda, mudarFicha, outrosDados, passarAoCorretor, porExtenso, type Resposta, somarAoLead } from "./agente.ts";
import { avisar } from "./avisos.ts";
import { avisarEquipe } from "./pessoas.ts";

// deno-lint-ignore no-explicit-any
type Qualquer = any;
const curto = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** Guarda na ficha e no lead (o cartão do painel) o que a pessoa contou. Devolve o que valeu. */
export async function anotar(c: Contexto, r: Resposta, e: Qualquer, campos: string[]): Promise<Record<string, string>> {
  const outros = outrosDados(e.outros), dados: Record<string, string> = {};
  const fone = String(e.telefone ?? "").replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  if (e.nome) dados.nome_completo = curto(e.nome, 100);
  if (/^\d{10,11}$/.test(fone)) dados.telefone = `(${fone.slice(0, 2)}) ${fone.slice(2, -4)}-${fone.slice(-4)}`;
  if (/^\S+@\S+\.\S+$/.test(String(e.email ?? ""))) dados.email = curto(e.email, 120);
  if (e.cidade) dados.cidade = curto(e.cidade, 80);
  for (const k of campos) if (e[k]) dados[k] = curto(e[k], 200);
  const tudo = { ...dados, ...outros };
  for (const [k, v] of Object.entries(tudo)) r.acoes.push(`Anotou ${({ area: "área", nome_completo: "nome", parte_contraria: "outra parte", melhor_horario: "melhor horário" } as Record<string, string>)[k] ?? k.replace(/_/g, " ")}: ${v}`);
  if (c.simular || !Object.keys(tudo).length) return dados;
  await mudarFicha(c, (d, f) => {
    if (dados.nome_completo) f.nome = dados.nome_completo;
    if (dados.telefone && !f.telefone) f.telefone = dados.telefone;
    if (dados.email) d.email = dados.email;
    if (dados.cidade) d.city = dados.cidade;
    if (Object.keys(outros).length) d.extra = juntarExtra(d.extra, outros);
  });
  await somarAoLead(c, tudo);
  return dados;
}

/** Move o cartão no funil do painel, só para a frente. */
export async function etapaDoLead(c: Contexto, contatoIds: string[], antes: string[], etapa: string) {
  const { data } = await c.db.from("leads").select("id, etapa").in("contato_id", contatoIds).order("criado_em", { ascending: false }).limit(1);
  const l = data?.[0] as Qualquer;
  if (l && antes.includes(l.etapa ?? "novo")) await c.db.from("leads").update({ etapa }).eq("id", l.id);
}

/** Reserva um horário livre. Trocar de horário não deixa duas reservas. */
export async function reservar(c: Contexto, r: Resposta, e: Qualquer, o: { evento: "Consulta" | "Visita"; quem: string; antes: string[]; etapa: string }) {
  const { agenda, visitas, pessoais, semAgenda } = await lerAgenda(c);
  if (semAgenda) return { erro: "Agenda indisponível. Chame alguém da equipe." };
  const hoje = agora(agenda.zone), livres = /^\d{4}-\d{2}-\d{2}$/.test(e.data ?? "") ? horariosLivres(agenda, [...visitas, ...pessoais], e.data, hoje) : [];
  if (!livres.includes(e.hora)) return { erro: "Horário indisponível.", livres_neste_dia: livres };
  const quando = `${porExtenso(e.data)} às ${e.hora}`, ok = { ok: true, situacao: `Reservado. ${o.quem} ainda confirma.` };
  r.acoes.push(`Reservou ${o.evento.toLowerCase()}: ${quando}`);
  if (c.simular) return ok;
  r.alterou = true;
  const f = await ficha(c), falhou = { erro: "Não consegui reservar. Chame alguém da equipe." };
  if (!f) return falhou;
  const pendente = visitas.find((v) => v.cliente_id === f.id && v.status === "A confirmar" && v.data >= hoje.dia);
  const linha = { data: e.data, hora: e.hora, duracao: agenda.duration, status: "A confirmar", imovel_id: null };
  const { error } = pendente
    ? await c.db.from("crm_visitas").update(linha).eq("id", pendente.id)
    : await c.db.from("crm_visitas").insert({ empresa_id: c.empresa.id, cliente_id: f.id, ...linha });
  if (error) return falhou;
  await somarAoLead(c, { [o.evento.toLowerCase()]: quando });
  await etapaDoLead(c, [c.contato!.id], o.antes, o.etapa);
  const { assunto } = await dadosDoLead(c);
  await avisar(c.db, c.empresa.id, { titulo: `📅 ${o.evento} pedida: ${f.nome}`, texto: `${quando}. Confirme na Agenda.`, cliente: f.id });
  await avisarEquipe(c.db, c.empresa.id, `📅 *${o.evento} pedida:* ${f.nome}, ${quando}.${assunto ? `\nAssunto: ${assunto}` : ""}\nQuer que eu confirme?`);
  return ok;
}

const nomeDe = async (c: Contexto) => (c.simular ? null : (await ficha(c))?.nome) ?? c.contato?.nome ?? "Uma pessoa";
/** Dúvida pontual: a equipe responde na conversa e a assistente continua. */
export async function perguntar(c: Contexto, r: Resposta, e: Qualquer, quem: string) {
  const n = r.acoes.length;
  await base(c, r, "perguntar_ao_corretor", e);
  r.acoes.splice(n, 1, `Mandou a pergunta para ${quem}: ${e.pergunta ?? ""}`);
  if (!c.simular) await avisarEquipe(c.db, c.empresa.id, `❓ *${await nomeDe(c)} quer saber:* ${curto(e.pergunta, 300)}\nResponda pelo painel, na conversa.`);
  return { ok: true, proximo: `Diga que vai confirmar isso com ${quem} e que a resposta chega por aqui. Se fizer sentido, siga com outro ponto.` };
}
/** Passa a conversa, com resumo, e avisa painel, celular e WhatsApp da equipe. */
export async function chamar(c: Contexto, r: Resposta, e: Qualquer, quem: string) {
  const motivo = `${e.urgente ? "URGENTE: " : ""}${e.motivo ?? ""}`.trim();
  r.transferir = true;
  r.acoes.push(`Chamou ${quem} (${motivo || "sem motivo"}): ${e.resumo ?? ""}`);
  if (!c.simular) {
    r.alterou = true;
    await passarAoCorretor(c, `${e.urgente ? "🚨 " : ""}${e.resumo ?? ""}`, motivo, String(e.humor ?? ""));
    await somarAoLead(c, { resumo: curto(e.resumo, 500), ...(e.urgente ? { urgente: "Sim" } : {}) });
    await avisarEquipe(c.db, c.empresa.id, `${e.urgente ? "🚨 *URGENTE:*" : "🔔"} *${await nomeDe(c)} precisa de você.*\n${curto(e.resumo || e.motivo, 600)}\nAssuma a conversa pelo painel.`);
  }
  return { ok: true, proximo: `Avise em uma frase que ${quem} vai continuar por aqui${e.urgente ? " e que já foi avisado da urgência" : ""}. Não prometa em quanto tempo.${e.urgente ? " Se há perigo agora, repita nesta mensagem o telefone de emergência: o que você escreveu antes desta ferramenta não chegou à pessoa." : ""}` };
}
