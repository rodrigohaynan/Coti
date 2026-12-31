// =====================================================================
// Entrega ao painel as fotos, áudios e documentos recebidos.
// GET /midia?mensagem_id=<uuid>  (com o JWT do usuário no cabeçalho)
// =====================================================================
import { clienteAdmin, CORS, json, papelNaEmpresa, usuarioDaRequisicao } from "../_shared/supabase.ts";
import { baixarMidia } from "../_shared/whatsapp.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  const usuario = await usuarioDaRequisicao(req);
  if (!usuario) return json({ erro: "Não autenticado" }, 401);

  const id = new URL(req.url).searchParams.get("mensagem_id");
  if (!id) return json({ erro: "mensagem_id é obrigatório" }, 400);

  const db = clienteAdmin();
  const { data: msg } = await db.from("mensagens")
    .select("empresa_id, conteudo, conversas(canal_id)").eq("id", id).maybeSingle();
  if (!msg) return json({ erro: "Mensagem não encontrada" }, 404);
  if (!(await papelNaEmpresa(db, usuario.id, msg.empresa_id))) return json({ erro: "Sem acesso" }, 403);

  // deno-lint-ignore no-explicit-any
  const midiaId = (msg.conteudo as any)?.midia_id ?? (msg.conteudo as any)?.document?.id; // recebida ou PDF que a assistente mandou
  if (!midiaId) return json({ erro: "Mensagem sem mídia" }, 400);

  // deno-lint-ignore no-explicit-any
  const canalId = (msg.conversas as any).canal_id;
  const { data: segredo } = await db.from("canais_segredos").select("access_token").eq("canal_id", canalId).single();

  try {
    const arquivo = await baixarMidia(midiaId, segredo!.access_token);
    return new Response(arquivo.body, {
      headers: {
        ...CORS,
        "Content-Type": arquivo.headers.get("Content-Type") ?? "application/octet-stream",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (e) {
    return json({ erro: "Mídia indisponível (a Meta guarda por tempo limitado)", detalhe: String(e) }, 502);
  }
});
