// =====================================================================
// Liga um número de WhatsApp (Cloud API) a uma empresa.
// POST { empresa_id, phone_number_id, waba_id, access_token, pin?, substituir? }
// Só dono/admin da empresa. O token fica em canais_segredos.
// =====================================================================
import { clienteAdmin, CORS, json, papelNaEmpresa, usuarioDaRequisicao } from "../_shared/supabase.ts";
import { configurar } from "./handler.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);

  const usuario = await usuarioDaRequisicao(req);
  if (!usuario) return json({ erro: "Não autenticado" }, 401);

  const corpo = await req.json().catch(() => ({}));
  if (!corpo.empresa_id) return json({ erro: "Informe empresa_id, phone_number_id, waba_id e access_token" }, 400);
  const db = clienteAdmin();
  const r = await configurar(db, await papelNaEmpresa(db, usuario.id, corpo.empresa_id), corpo);
  return json(r.dados, r.status);
});
