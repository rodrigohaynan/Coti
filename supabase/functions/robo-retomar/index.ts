// Chamada a cada 10 minutos pelo agendador do banco (pg_cron). Retoma conversas antes de fechar a janela de 24 horas.
// Deploy sem verificação de JWT: a chave do agendador é conferida aqui.
import { clienteAdmin } from "../_shared/supabase.ts";
import { confirmarVisitas } from "../_shared/confirmacao.ts";
import { ensaiar, ensaiarAtendimento, ensaiarPessoal, ensaiarSegmento, mandarListaPessoal, retomarTudo } from "../_shared/retomada.ts";

Deno.serve(async (req) => {
  const db = clienteAdmin();
  const { data } = await db.from("instagram_agendador").select("chave").maybeSingle();
  if (!data?.chave || req.headers.get("x-chave") !== data.chave) return new Response("não autorizado", { status: 401 });
  const { ensaio, lista, ficticia, empresa, mensagens, conversa, pessoal } = await req.json().catch(() => ({}));
  if (lista && conversa) return Response.json(await mandarListaPessoal(db, String(conversa), String(lista)));
  if (ficticia && Array.isArray(mensagens)) return Response.json(await ensaiarSegmento(db, ficticia, mensagens));
  if (empresa && pessoal && Array.isArray(mensagens)) return Response.json(await ensaiarPessoal(db, String(empresa), mensagens));
  if (empresa && Array.isArray(mensagens)) return Response.json(await ensaiarAtendimento(db, String(empresa), mensagens, conversa));
  if (ensaio) return Response.json(await ensaiar(db, String(ensaio)));
  const trabalho = confirmarVisitas(db).catch((e) => console.error("confirmar visitas", e))
    .then(() => retomarTudo(db)).catch((e) => console.error("robo retomar", e));
  // deno-lint-ignore no-explicit-any
  const runtime = (globalThis as any).EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(trabalho);
  else await trabalho;
  return new Response("ok");
});
