// Chamada de hora em hora pelo agendador do banco (pg_cron). Aprende com as conversas que já esfriaram.
// Deploy sem verificação de JWT: a chave do agendador é conferida aqui.
import { clienteAdmin } from "../_shared/supabase.ts";
import { aprenderTudo } from "../_shared/aprendizado.ts";

Deno.serve(async (req) => {
  const db = clienteAdmin();
  const { data } = await db.from("instagram_agendador").select("chave").maybeSingle();
  if (!data?.chave || req.headers.get("x-chave") !== data.chave) return new Response("não autorizado", { status: 401 });
  const trabalho = aprenderTudo(db).catch((e) => console.error("robo aprender", e));
  // deno-lint-ignore no-explicit-any
  const runtime = (globalThis as any).EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(trabalho);
  else await trabalho;
  return new Response("ok");
});
