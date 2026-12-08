import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

export function clienteAdmin(): SupabaseClient {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
}

export const CORS = {
  "Access-Control-Allow-Origin": Deno.env.get("PAINEL_ORIGEM") ?? "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};

export function json(dados: unknown, status = 200): Response {
  return new Response(JSON.stringify(dados), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

/** Identifica o usuário do painel pelo JWT enviado no cabeçalho. */
export async function usuarioDaRequisicao(req: Request): Promise<{ id: string } | null> {
  const jwt = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!jwt) return null;
  const { data, error } = await clienteAdmin().auth.getUser(jwt);
  if (error || !data.user) return null;
  return { id: data.user.id };
}

export async function papelNaEmpresa(
  db: SupabaseClient,
  userId: string,
  empresaId: string,
): Promise<string | null> {
  const { data } = await db
    .from("membros")
    .select("papel")
    .eq("empresa_id", empresaId)
    .eq("user_id", userId)
    .maybeSingle();
  return data?.papel ?? null;
}
