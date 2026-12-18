// Ações do CRM sobre o atendente com IA: situação, teste de conversa e avisos no celular.
import { clienteAdmin, CORS, json, papelNaEmpresa, usuarioDaRequisicao } from "../_shared/supabase.ts";
import { tratarAcao } from "./handler.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "metodo" }, 405);
  const usuario = await usuarioDaRequisicao(req);
  if (!usuario) return json({ erro: "sem_login", mensagem: "Entre de novo." }, 401);
  const corpo = await req.json().catch(() => null);
  const db = clienteAdmin();
  const papel = corpo?.empresa_id && await papelNaEmpresa(db, usuario.id, String(corpo.empresa_id));
  if (!papel) return json({ erro: "sem_acesso", mensagem: "Você não tem acesso a esta empresa." }, 403);
  const { status, dados } = await tratarAcao(db, usuario.id, papel, corpo);
  return json(dados, status);
});
