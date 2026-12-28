// Quem manda na assistente pelo WhatsApp. O telefone decide a função e separa a vida pessoal de cada um.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { chaveFone } from "./agente.ts";
import { JANELA, mandar } from "./lembretes.ts";

// deno-lint-ignore no-explicit-any
type Qualquer = any;
export interface Pessoa {
  fone: string;
  nome: string;
  funcao: "negocio" | "pessoal";
}

/** Só número do Brasil cadastrado pela empresa. O remetente vem da Meta, com assinatura conferida. */
export async function pessoaDe(db: SupabaseClient, empresaId: string, waId: string): Promise<Pessoa | null> {
  const fone = chaveFone(waId);
  if (!fone || !waId.startsWith("55")) return null;
  const { data, error } = await db.from("assistente_pessoas").select("fone, nome, funcao").eq("empresa_id", empresaId).eq("fone", fone).maybeSingle();
  if (error) throw error; // sem saber quem é, não dá para tratar o chefe como cliente
  return data as Pessoa | null;
}

/** Leva um aviso ao WhatsApp de quem cuida do negócio, se a pessoa falou com a assistente nas últimas 24 horas (regra da Meta). */
export async function avisarEquipe(db: SupabaseClient, empresaId: string, texto: string): Promise<number> {
  try {
    const { data: pessoas } = await db.from("assistente_pessoas").select("fone").eq("empresa_id", empresaId).eq("funcao", "negocio");
    const fones = ((pessoas ?? []) as Qualquer[]).map((p) => p.fone);
    if (!fones.length) return 0;
    const { data: contatos } = await db.from("contatos").select("id, wa_id").eq("empresa_id", empresaId).eq("interno", true);
    const ids = ((contatos ?? []) as Qualquer[]).filter((k) => fones.includes(chaveFone(k.wa_id))).map((k) => k.id);
    if (!ids.length) return 0;
    const { data: conversas } = await db.from("conversas").select("id, canal_id, contato_id").in("contato_id", ids)
      .neq("status", "encerrada").gt("ultima_entrada_em", new Date(Date.now() - JANELA).toISOString());
    let enviados = 0;
    for (const k of (conversas ?? []) as Qualquer[]) if (!(await mandar(db, k, empresaId, texto))) enviados++;
    return enviados;
  } catch (e) {
    console.error("avisar equipe", e);
    return 0;
  }
}
