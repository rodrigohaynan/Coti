// Envia anúncios de imóveis para o Gerenciador de Anúncios da Meta. Só dono/admin.
// POST { empresa_id, acao: "situacao" | "conectar" | "desconectar" | "publicacoes" | "criar" | "ligar" | "pausar" | "textos" | "auditar" | "aplicar" | "auto" }
import { clienteAdmin, CORS, json, papelNaEmpresa, usuarioDaRequisicao } from "../_shared/supabase.ts";
import { tratar } from "./handler.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "metodo" }, 405);
  const usuario = await usuarioDaRequisicao(req);
  if (!usuario) return json({ erro: "sem_login", mensagem: "Entre de novo." }, 401);
  const corpo = await req.json().catch(() => null);
  if (!corpo?.empresa_id) return json({ erro: "empresa", mensagem: "Empresa não informada." }, 400);
  const db = clienteAdmin();
  const r = await tratar(db, await papelNaEmpresa(db, usuario.id, String(corpo.empresa_id)), corpo);
  return json(r.dados, r.status);
});
