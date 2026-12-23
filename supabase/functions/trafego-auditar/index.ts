// Chamada a cada 6 horas pelo agendador do banco (pg_cron). Confere os anúncios de todas as empresas.
// Deploy sem verificação de JWT: a chave do agendador é conferida aqui.
import { clienteAdmin } from "../_shared/supabase.ts";
import { auditarTudo } from "../trafego-pago/auditoria.ts";

Deno.serve(async (req) => {
  const db = clienteAdmin();
  const { data } = await db.from("instagram_agendador").select("chave").maybeSingle();
  if (!data?.chave || req.headers.get("x-chave") !== data.chave) return new Response("não autorizado", { status: 401 });
  const trabalho = auditarTudo(db).catch((e) => console.error("trafego auditar", e));
  // deno-lint-ignore no-explicit-any
  const runtime = (globalThis as any).EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(trabalho);
  else await trabalho;
  return new Response("ok");
});
