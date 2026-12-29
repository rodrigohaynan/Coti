// =====================================================================
// Confirmação de visita: a assistente escreve ao cliente às 7h ou 8h do
// dia. Se a janela de 24 horas da Meta fechar antes disso, escreve
// enquanto ainda dá. Com a janela fechada, avisa o corretor com a
// mensagem pronta para ele mandar com um toque.
// =====================================================================
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { type Contexto, iaLiberada, iaLigada, lerAgenda, porExtenso, somarDias } from "./agente.ts";
import { avisar } from "./avisos.ts";
import { instante, linkWhatsApp, mandar } from "./lembretes.ts";
import { comArtigo } from "./nomes.ts";
import { avisarEquipe } from "./pessoas.ts";
import { horaDeRetomar } from "./retomada.ts";

// deno-lint-ignore no-explicit-any
type Qualquer = any;
const HORA = 3600_000, MIN = 60_000;

/** 8h do dia. Visita antes das 10h, às 7h. Antes das 8h, na véspera às 18h30. */
export const horaDeConfirmar = (data: string, hora: string, zona: string): number =>
  Date.parse(hora < "08:00" ? instante(somarDias(data, -1), "18:30", zona) : instante(data, hora < "10:00" ? "07:00" : "08:00", zona));

const falarHora = (h: string) => `${Number(h.slice(0, 2))}h${h.slice(3, 5) === "00" ? "" : h.slice(3, 5)}`;
export function textoConfirmacao(nome: string | null, imovel: Qualquer, corretor: string, data: string, hora: string, hoje: string, relogioAgora: string): string {
  const primeiro = String(nome ?? "").startsWith("@") ? "" : String(nome ?? "").match(/\p{L}{2,}/u)?.[0] ?? "";
  const saudacao = relogioAgora < "12:00" ? "Bom dia" : relogioAgora < "18:00" ? "Boa tarde" : "Boa noite";
  const onde = imovel ? ` ${comArtigo(imovel).replace(/^a /, "à ").replace(/^o /, "ao ")}` : "";
  const dia = data === hoje ? "é hoje" : data === somarDias(hoje, 1) ? "é amanhã" : `é ${porExtenso(data)}`;
  return `${saudacao}${primeiro ? `, ${primeiro}` : ""}! Sua visita${onde} com o ${corretor} ${dia}, às ${falarHora(hora)}. Está tudo certo para você?`;
}

export async function confirmarVisitas(db: SupabaseClient, agora = Date.now()) {
  const dia = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const { data, error } = await db.from("crm_visitas").select("id, empresa_id, cliente_id, imovel_id, data, hora, status, criado_em, confirma_dia, confirma_janela, empresas(id, nome, segmento, config)")
    .in("status", ["Confirmada", "A confirmar"]).gt("data", dia(agora - 48 * HORA)).lt("data", dia(agora + 96 * HORA)).limit(200);
  if (error) throw error;
  for (const v of (data ?? []) as Qualquer[]) {
    const e = v.empresas;
    if (e?.segmento !== "imobiliario" || !iaLigada(e) || e.config?.ia?.confirmar_visitas === false || !v.cliente_id) continue;
    try {
      await confirmar(db, v, agora);
    } catch (erro) {
      console.error("confirmar visita", v.id, erro);
    }
  }
}

async function confirmar(db: SupabaseClient, v: Qualquer, agora: number) {
  const empresa = v.empresas, c: Contexto = { db, empresa: { id: empresa.id, nome: empresa.nome, segmento: empresa.segmento, config: empresa.config } };
  const zona = (await lerAgenda(c)).agenda.zone, hora = String(v.hora).slice(0, 5), chave = `${v.data} ${hora}`;
  const local = (ms: number) => new Date(ms).toLocaleString("sv-SE", { timeZone: zona }).split(" ");
  const [hoje, agoraH] = local(agora);
  const comeca = Date.parse(instante(v.data, hora, zona));
  if (comeca - agora < 30 * MIN || v.data > somarDias(hoje, 2)) return;
  // Marca antes de escrever: duas chamadas juntas não mandam duas vezes
  const marcar = async (campo: "confirma_dia" | "confirma_janela", valor: string) => {
    const q = db.from("crm_visitas").update({ [campo]: valor }).eq("id", v.id).eq("status", v.status);
    const { data } = await (v[campo] == null ? q.is(campo, null) : q.eq(campo, v[campo])).select("id");
    return !!data?.length;
  };
  const { data: cliente } = await db.from("crm_clientes").select("id, nome, telefone, dados, contato_id").eq("id", v.cliente_id).maybeSingle() as { data: Qualquer };
  if (!cliente) return;
  const quando = `${v.data === hoje ? "hoje" : v.data === somarDias(hoje, 1) ? "amanhã" : porExtenso(v.data)} às ${falarHora(hora)}`;
  const chamar = async (titulo: string, texto: string, link: string | null = null) => {
    await avisar(db, v.empresa_id, { titulo, texto, cliente: cliente.id });
    await avisarEquipe(db, v.empresa_id, `*${titulo}*\n${texto}${link ? `\n\nToque para enviar: ${link}` : ""}`);
  };

  if (v.status === "A confirmar") {
    // Quem confirma é o corretor: sem isso, não dá para dizer ao cliente que está certo
    if (agora < Date.parse(instante(somarDias(v.data, -1), "18:00", zona)) || agora - Date.parse(v.criado_em) < 2 * HORA || v.confirma_dia === `pendente ${chave}`) return;
    if (await marcar("confirma_dia", `pendente ${chave}`)) await chamar("📅 Visita esperando você confirmar", `${cliente.nome}, ${quando}. Confirme no CRM para eu avisar o cliente.`);
    return;
  }

  const { data: ks } = await db.from("contatos").select("id").eq("cliente_id", cliente.id);
  const contatos = [...new Set([cliente.contato_id, ...((ks ?? []) as Qualquer[]).map((k) => k.id)].filter(Boolean))];
  const { data: conversas } = contatos.length
    ? await db.from("conversas").select("id, canal_id, contato_id, status, fluxo_estado, ultima_entrada_em").in("contato_id", contatos).order("ultima_entrada_em", { ascending: false }).limit(10)
    : { data: [] };
  const k = ((conversas ?? []) as Qualquer[]).find((x) => x.ultima_entrada_em);
  const entrada = k ? Date.parse(k.ultima_entrada_em) : 0, fecha = entrada + 24 * HORA - 5 * MIN, aberta = agora < fecha;
  if (entrada && local(entrada)[0] === v.data) return; // já falou com a gente hoje
  const alvo = horaDeConfirmar(v.data, hora, zona);
  const { data: imovel } = v.imovel_id ? await db.from("imoveis").select("tipo, bairro").eq("id", v.imovel_id).maybeSingle() : { data: null };
  const corretor = String(empresa.config?.ia?.corretor || "Rodrigo Amaral").split(" ")[0];
  const texto = textoConfirmacao(cliente.nome, imovel, corretor, v.data, hora, hoje, agoraH);
  const escrever = async (): Promise<string | null> => {
    if (cliente.dados?.consent === "Não deseja") return "O cliente pediu para não receber mensagens.";
    if (!aberta) return "O cliente não escreve há mais de 24 horas, e a Meta não deixa a assistente chamar.";
    if (!(await iaLiberada(db, v.empresa_id))) return "A assistente está desligada.";
    const erro = await mandar(db, k, v.empresa_id, texto);
    if (erro) return `A Meta recusou o envio: ${erro}`;
    const { data: atual } = await db.from("conversas").select("fluxo_estado").eq("id", k.id).maybeSingle();
    await db.from("conversas").update({ fluxo_estado: { ...(atual?.fluxo_estado ?? {}), visita_perguntada: quando } }).eq("id", k.id);
    await avisar(db, v.empresa_id, { titulo: `📅 Pedi a confirmação da visita: ${cliente.nome}`, texto, cliente: cliente.id });
    return null;
  };

  if (agora >= alvo) {
    if (v.confirma_dia === chave) return;
    if (k) { // o corretor já falou com ele hoje
      const { data: minhas } = await db.from("mensagens").select("id").eq("conversa_id", k.id).eq("direcao", "saida").eq("autor", "atendente").gt("criado_em", instante(hoje, "04:00", zona)).limit(1);
      if (v.data === hoje && minhas?.length) return void await marcar("confirma_dia", chave);
    }
    if (!(await marcar("confirma_dia", chave))) return;
    const erro = await escrever();
    if (erro) {
      const link = linkWhatsApp(cliente.telefone, texto);
      await chamar("📅 Confirme esta visita", `${cliente.nome}, ${quando}. ${erro}${link ? " A mensagem pronta está no seu WhatsApp com a assistente ou no CRM." : " A ficha está sem telefone."}`, link);
    }
    return;
  }
  // A janela fecha antes da hora de confirmar: escreve uma vez enquanto ainda dá
  if (!aberta || fecha > alvo || v.confirma_janela === chave) return;
  const antes = horaDeRetomar(k.ultima_entrada_em, zona);
  if (!antes || agora < antes) return;
  if (await marcar("confirma_janela", chave)) await escrever();
}
