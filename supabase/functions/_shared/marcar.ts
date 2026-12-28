// =====================================================================
// Lista de marcar no WhatsApp. A Meta não tem enquete na API: usa um
// formulário (Flow) com caixas de marcar. Se ela recusar, cai para a
// lista de tocar, que risca um item por vez.
// =====================================================================
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { criarFluxo } from "./whatsapp.ts";

// deno-lint-ignore no-explicit-any
type Qualquer = any;
export type EnviarPayload = (payload: Record<string, unknown>, texto: string, tipo: string) => Promise<boolean>;
const DIA = 86400_000, POR_VEZ = 20;
const corta = (s: string, n: number) => s.length > n ? s.slice(0, n - 1) + "…" : s;

/** O formulário é um só; título e itens vão em cada envio. A Meta aposenta versões antigas: conferir em developers.facebook.com, Flows, changelog. */
export const FORMULARIO = {
  version: "7.3",
  screens: [{
    id: "LISTA",
    title: "Sua lista",
    terminal: true,
    success: true,
    data: {
      titulo: { type: "string", __example__: "Compras" },
      itens: {
        type: "array",
        items: { type: "object", properties: { id: { type: "string" }, title: { type: "string" }, description: { type: "string" } } },
        __example__: [{ id: "1", title: "Café", description: "2 pacotes" }],
      },
    },
    layout: {
      type: "SingleColumnLayout",
      children: [{
        type: "Form",
        name: "form",
        children: [
          { type: "TextHeading", text: "${data.titulo}" },
          { type: "CheckboxGroup", name: "marcados", label: "Marque o que já foi", required: true, "data-source": "${data.itens}" },
          { type: "Footer", label: "Salvar", "on-click-action": { name: "complete", payload: { marcados: "${form.marcados}" } } },
        ],
      }],
    },
  }],
};

/** Id do formulário deste número. Cria no primeiro uso; se a Meta recusar, só tenta de novo depois de um dia. */
async function formularioDe(db: SupabaseClient, canalId: string, token: string): Promise<{ id: string; modo: string } | null> {
  const { data: canal } = await db.from("canais_whatsapp").select("id, waba_id, fluxo_lista").eq("id", canalId).maybeSingle();
  const f = (canal as Qualquer)?.fluxo_lista;
  // Em modo de teste, uma vez por dia confere se a Meta já deixa publicar
  const recente = f?.em && Date.now() - Date.parse(f.em) < DIA;
  if (f?.id && (f.modo === "published" || recente)) return f;
  if (!canal || recente) return null;
  let novo: Qualquer;
  try {
    novo = { ...(await criarFluxo((canal as Qualquer).waba_id, token, "cotidiana_lista_de_marcar", FORMULARIO)), em: new Date().toISOString() };
  } catch (e) {
    console.error("formulário da lista", e);
    novo = { erro: String((e as Error)?.message ?? e).slice(0, 500), em: new Date().toISOString() };
  }
  await db.from("canais_whatsapp").update({ fluxo_lista: novo }).eq("id", canalId);
  return novo.id ? novo : null;
}

export interface ItemDaLista {
  id: string;
  item: string;
}
/** Manda a lista para marcar. Devolve como foi: "marcar" (vários de uma vez), "tocar" (um por vez) ou null. */
export async function mandarLista(
  db: SupabaseClient,
  o: { para: string; canalId: string; token: string; enviar: EnviarPayload; lista: string; itens: ItemDaLista[]; aviso?: string },
): Promise<"marcar" | "tocar" | null> {
  const base = { messaging_product: "whatsapp", recipient_type: "individual", to: o.para, type: "interactive" };
  const historico = `${o.aviso ? o.aviso + "\n" : ""}Lista ${o.lista}, para marcar:\n${o.itens.map((i) => `☐ ${i.item}`).join("\n")}`;
  const texto = corta(`${o.aviso ? o.aviso + "\n\n" : ""}*${o.lista}*\n${o.itens.map((i) => `☐ ${i.item}`).join("\n")}`, 1024);
  const form = await formularioDe(db, o.canalId, o.token);
  if (form) {
    const itens = o.itens.slice(0, POR_VEZ).map((i) => ({ id: i.id, title: corta(i.item, 30), description: i.item.length > 30 ? corta(i.item, 300) : "" }));
    const foi = await o.enviar({
      ...base,
      interactive: {
        type: "flow", body: { text: texto },
        action: { name: "flow", parameters: { flow_message_version: "3", flow_token: `lista:${crypto.randomUUID()}`, flow_id: form.id, mode: form.modo, flow_cta: "Marcar itens", flow_action: "navigate", flow_action_payload: { screen: "LISTA", data: { titulo: corta(o.lista, 60), itens } } } },
      },
    }, historico, "interactive");
    if (foi) return "marcar";
  }
  const foi = await o.enviar({
    ...base,
    interactive: {
      type: "list", body: { text: texto },
      action: { button: "Riscar um item", sections: [{ title: corta(o.lista, 24), rows: o.itens.slice(0, 10).map((i) => ({ id: `riscar:${i.id}`, title: corta(i.item, 24), ...(i.item.length > 24 ? { description: corta(i.item, 72) } : {}) })) }] },
    },
  }, historico, "interactive");
  return foi ? "tocar" : null;
}

/** Itens que a pessoa marcou, vindos do formulário ou do toque. null quando a mensagem não é isso. */
export function marcadosEm(bruto: Qualquer): string[] | null {
  const i = bruto?.interactive;
  const toque = i?.list_reply?.id;
  if (typeof toque === "string" && toque.startsWith("riscar:")) return [toque.slice(7)];
  if (i?.type !== "nfm_reply") return null;
  try {
    const r = JSON.parse(i.nfm_reply?.response_json ?? "{}");
    if (!String(r.flow_token ?? "").startsWith("lista:")) return null;
    return (Array.isArray(r.marcados) ? r.marcados : []).map(String).slice(0, 50);
  } catch {
    return null;
  }
}

/** Risca o que a pessoa marcou e devolve a lista atualizada. Só mexe no que é dela. */
export async function riscarMarcados(
  db: SupabaseClient,
  o: { empresaId: string; fone: string; mensagemId: string; ids: string[]; para: string; canalId: string; token: string; enviar: EnviarPayload; dizer: (t: string) => Promise<unknown> },
) {
  const ler = async () => {
    const { data, error } = await db.from("pessoal_listas").select("id, lista, item, feito_em").eq("empresa_id", o.empresaId).eq("fone", o.fone).order("criado_em", { ascending: true }).limit(2000);
    if (error) throw error;
    return (data ?? []) as Qualquer[];
  };
  const antes = await ler(), meus = antes.filter((i) => o.ids.includes(i.id));
  if (!meus.length) return await o.dizer("Não achei esses itens na sua lista. Peça a lista de novo, que eu mando a mais atual.");
  const agora = meus.filter((i) => !i.feito_em), lista = meus[0].lista;
  if (agora.length) {
    const { error } = await db.from("pessoal_listas").update({ feito_em: new Date().toISOString() }).in("id", agora.map((i) => i.id));
    if (error) throw error;
  }
  const nomes = meus.map((i) => i.item).join(", ");
  await db.from("mensagens").update({ texto: `☑️ ${nomes}` }).eq("id", o.mensagemId);
  const restam = antes.filter((i) => i.lista === lista && !i.feito_em && !o.ids.includes(i.id));
  if (!restam.length) return await o.dizer(`☑️ ${nomes}\n\nTudo riscado: a lista *${lista}* está completa.`);
  const foi = await mandarLista(db, { ...o, lista, itens: restam, aviso: `☑️ ${nomes}\nFalta${restam.length > 1 ? "m" : ""} ${restam.length}:` });
  if (!foi) await o.dizer(`☑️ ${nomes}\n\nAinda falta:\n${restam.map((i) => `☐ ${i.item}`).join("\n")}`);
}
