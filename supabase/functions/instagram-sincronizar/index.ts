// Chamada a cada 30 segundos pelo agendador do banco (pg_cron).
// Deploy sem verificação de JWT: a chave do agendador é conferida aqui.
import { clienteAdmin } from "../_shared/supabase.ts";
import { sincronizarTudo } from "./handler.ts";

Deno.serve(async (req) => {
  const db = clienteAdmin();
  const { data } = await db.from("instagram_agendador").select("chave").maybeSingle();
  if (!data?.chave || req.headers.get("x-chave") !== data.chave) return new Response("não autorizado", { status: 401 });
  const trabalho = sincronizarTudo(db).catch((e) => console.error("Instagram", e));
  // deno-lint-ignore no-explicit-any
  const runtime = (globalThis as any).EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(trabalho);
  else await trabalho;
  return new Response("ok");
});
