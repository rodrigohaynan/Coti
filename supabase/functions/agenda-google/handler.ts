import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { chave, ErroGoogle, sincronizarConta, testar } from "./agenda.ts";

// deno-lint-ignore no-explicit-any
type Qualquer = any;
const falha = (status: number, erro: string, mensagem: string) => ({ status, dados: { erro, mensagem } as Qualquer });
const ok = (dados: Qualquer) => ({ status: 200, dados });

export async function tratar(db: SupabaseClient, papel: string | null, corpo: Qualquer) {
  if (!papel || !["dono", "admin"].includes(papel)) return falha(403, "papel", "Só o administrador pode ligar o Google Agenda.");
  const empresa_id = String(corpo.empresa_id);
  const { data: conta, error } = await db.from("agenda_google_contas").select("empresa_id, calendario, erro, sincronizado_em").eq("empresa_id", empresa_id).maybeSingle();
  if (error) return falha(500, "banco", "Não consegui ler a ligação com o Google Agenda.");
  switch (corpo.acao) {
    case "situacao":
      return ok({ email: chave()?.email ?? null, conta });
    case "conectar": {
      const calendario = String(corpo.calendario ?? "").trim().toLowerCase();
      if (!/^[^\s@/]+@[^\s@/]+\.[a-z]{2,}$/.test(calendario)) return falha(400, "email", "Escreva o e-mail do Google dono da agenda.");
      if (!chave()) return falha(409, "chave", "Falta colar no Supabase a chave do Google.");
      const { data: outra } = await db.from("agenda_google_contas").select("empresa_id").eq("calendario", calendario).maybeSingle();
      if (outra && outra.empresa_id !== empresa_id) return falha(409, "em_uso", "Essa agenda já está ligada a outra empresa.");
      try {
        await testar(calendario);
      } catch (e) {
        console.error("agenda conectar", e);
        return falha(400, "google", e instanceof ErroGoogle ? e.message : "Não consegui falar com o Google. Tente de novo.");
      }
      if (conta && conta.calendario !== calendario) await db.from("agenda_google_eventos").delete().eq("empresa_id", empresa_id);
      const nova = { empresa_id, calendario, erro: null };
      const { error: e } = await db.from("agenda_google_contas").upsert(nova, { onConflict: "empresa_id" });
      if (e) return falha(500, "banco", "Não consegui salvar a ligação.");
      return ok({ ok: true, erro: await sincronizarConta(db, nova) });
    }
    case "sincronizar":
      return conta ? ok({ ok: true, erro: await sincronizarConta(db, conta) }) : falha(404, "conta", "O Google Agenda não está ligado.");
    // As visitas já enviadas ficam no Google
    case "desconectar":
      await db.from("agenda_google_eventos").delete().eq("empresa_id", empresa_id);
      await db.from("agenda_google_contas").delete().eq("empresa_id", empresa_id);
      return ok({ ok: true });
  }
  return falha(400, "acao", "Ação desconhecida.");
}
