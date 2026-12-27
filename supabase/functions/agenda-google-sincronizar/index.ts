// Chamada pelo banco quando uma visita ou um lembrete muda, na hora de cada lembrete e a cada 15 minutos.
// Avisa os lembretes vencidos e leva visitas e lembretes ao Google Agenda.
// Deploy sem verificação de JWT: a chave do agendador é conferida aqui.
import { clienteAdmin } from "../_shared/supabase.ts";
import { avisarLembretes, avisarPessoais } from "../_shared/lembretes.ts";
import { sincronizarTudo } from "../agenda-google/agenda.ts";

Deno.serve(async (req) => {
  const db = clienteAdmin();
  const { data } = await db.from("instagram_agendador").select("chave").maybeSingle();
  if (!data?.chave || req.headers.get("x-chave") !== data.chave) return new Response("não autorizado", { status: 401 });
  const trabalho = avisarLembretes(db).catch((e) => console.error("lembretes", e))
    .then(() => avisarPessoais(db)).catch((e) => console.error("avisos pessoais", e))
    .then(() => sincronizarTudo(db)).catch((e) => console.error("agenda google", e));
  // deno-lint-ignore no-explicit-any
  const runtime = (globalThis as any).EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(trabalho);
  else await trabalho;
  return new Response("ok");
});
