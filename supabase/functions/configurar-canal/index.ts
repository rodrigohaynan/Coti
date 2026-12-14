// =====================================================================
// Liga um número de WhatsApp (Cloud API) a uma empresa.
// POST { empresa_id, phone_number_id, waba_id, access_token }
// Só dono/admin da empresa. O token fica em canais_segredos.
// =====================================================================
import { clienteAdmin, CORS, json, papelNaEmpresa, usuarioDaRequisicao } from "../_shared/supabase.ts";
import { assinarWebhookDaWaba, dadosDoNumero, ErroWhatsApp, tokenLongo } from "../_shared/whatsapp.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);

  const usuario = await usuarioDaRequisicao(req);
  if (!usuario) return json({ erro: "Não autenticado" }, 401);

  const corpo = await req.json().catch(() => ({}));
  const { empresa_id, phone_number_id, waba_id } = corpo;
  let access_token: string = corpo.access_token;
  if (!empresa_id || !phone_number_id || !waba_id || !access_token) {
    return json({ erro: "Informe empresa_id, phone_number_id, waba_id e access_token" }, 400);
  }

  const db = clienteAdmin();
  const papel = await papelNaEmpresa(db, usuario.id, empresa_id);
  if (papel !== "dono" && papel !== "admin") return json({ erro: "Só dono ou admin pode configurar canais" }, 403);

  // Token temporário vira token de ~60 dias (o permanente segue igual)
  const longo = await tokenLongo(access_token);
  access_token = longo.token;

  // Confere se o token enxerga o número antes de salvar
  let info: { display_phone_number?: string; verified_name?: string; quality_rating?: string };
  try {
    info = await dadosDoNumero(phone_number_id, access_token);
    await assinarWebhookDaWaba(waba_id, access_token);
  } catch (e) {
    const msg = e instanceof ErroWhatsApp ? e.message : String(e);
    return json({ erro: "meta_recusou", mensagem: msg }, 400);
  }

  const { data: existente } = await db.from("canais_whatsapp")
    .select("id, empresa_id").eq("phone_number_id", phone_number_id).maybeSingle();
  if (existente && existente.empresa_id !== empresa_id) {
    return json({ erro: "Este número já está ligado a outra empresa" }, 409);
  }

  const { data: canal, error } = await db.from("canais_whatsapp").upsert({
    ...(existente ? { id: existente.id } : {}),
    empresa_id,
    phone_number_id,
    waba_id,
    numero_exibicao: info.display_phone_number ?? null,
    nome: info.verified_name ?? null,
    ativo: true,
  }, { onConflict: "phone_number_id" }).select("*").single();
  if (error) return json({ erro: error.message }, 500);

  const { error: erroSegredo } = await db.from("canais_segredos").upsert({
    canal_id: canal.id,
    access_token,
    atualizado_em: new Date().toISOString(),
  });
  if (erroSegredo) return json({ erro: erroSegredo.message }, 500);

  return json({ ok: true, canal, qualidade: info.quality_rating ?? null, token_expira_em: longo.expiraEm });
});
