// Confere na Meta, registra e grava o número de WhatsApp de uma empresa.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { assinarWebhookDaWaba, dadosDoNumero, ErroWhatsApp, registrarNumero, tokenLongo } from "../_shared/whatsapp.ts";

// deno-lint-ignore no-explicit-any
type Qualquer = any;
const falha = (status: number, erro: string, mensagem = erro) => ({ status, dados: { erro, mensagem } as Qualquer });

const EXPLICA: Record<number, string> = {
  100: "A Meta não encontrou esse número. Confira se os dois códigos estão certos e se o acesso é da mesma conta.",
  133005: "O PIN não confere com o que já foi criado para esse número. Use o PIN antigo ou redefina no Gerenciador do WhatsApp.",
  133006: "O número ainda não foi confirmado por SMS ou ligação. Confirme na Meta e tente de novo.",
  133008: "Muitas tentativas de PIN. Espere um pouco e tente de novo.",
  133009: "Muitas tentativas de PIN. Espere um pouco e tente de novo.",
  133016: "A Meta bloqueou novos registros desse número por 72 horas, por excesso de tentativas.",
};

/**
 * pin: 6 números, só para número novo (registra na Cloud API).
 * substituir: desliga os outros números de WhatsApp da empresa depois que este funcionar.
 */
export async function configurar(db: SupabaseClient, papel: string | null, corpo: Qualquer) {
  const limpo = (v: unknown) => String(v ?? "").trim();
  const empresa_id = limpo(corpo.empresa_id), phone_number_id = limpo(corpo.phone_number_id), waba_id = limpo(corpo.waba_id), pin = limpo(corpo.pin);
  let access_token = limpo(corpo.access_token);
  if (papel !== "dono" && papel !== "admin") return falha(403, "Só dono ou admin pode configurar canais");
  if (!/^\d{5,30}$/.test(phone_number_id) || !/^\d{5,30}$/.test(waba_id)) {
    return falha(400, "codigos", "Os dois códigos da Meta têm só números. Copie de novo, sem o número de telefone.");
  }
  if (!access_token) return falha(400, "token", "Cole o token da Meta.");
  if (pin && !/^\d{6}$/.test(pin)) return falha(400, "pin", "O PIN precisa ter 6 números.");

  // Antes de mexer na Meta: número de outra empresa não pode ser registrado por aqui
  const { data: existente } = await db.from("canais_whatsapp")
    .select("id, empresa_id").eq("phone_number_id", phone_number_id).maybeSingle();
  if (existente && existente.empresa_id !== empresa_id) {
    return falha(409, "Este número já está ligado a outra empresa");
  }

  // Token temporário vira token de ~60 dias (o permanente segue igual)
  const longo = await tokenLongo(access_token);
  access_token = longo.token;

  // Confere se o token enxerga o número antes de salvar
  let info: { display_phone_number?: string; verified_name?: string; quality_rating?: string };
  try {
    info = await dadosDoNumero(phone_number_id, access_token);
    if (pin) await registrarNumero(phone_number_id, access_token, pin);
    await assinarWebhookDaWaba(waba_id, access_token);
  } catch (e) {
    const msg = e instanceof ErroWhatsApp ? EXPLICA[e.codigo ?? 0] ?? e.message : String(e);
    return falha(400, "meta_recusou", msg);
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
  if (error) return falha(500, error.message);

  const { error: erroSegredo } = await db.from("canais_segredos").upsert({
    canal_id: canal.id,
    access_token,
    atualizado_em: new Date().toISOString(),
  });
  if (erroSegredo) return falha(500, erroSegredo.message);

  if (corpo.substituir === true) {
    const { data: outros } = await db.from("canais_whatsapp").select("id, tipo").eq("empresa_id", empresa_id).eq("ativo", true);
    const ids = ((outros ?? []) as Qualquer[]).filter((c) => c.id !== canal.id && c.tipo !== "instagram").map((c) => c.id);
    if (ids.length) await db.from("canais_whatsapp").update({ ativo: false }).in("id", ids);
  }
  return { status: 200, dados: { ok: true, canal, qualidade: info.quality_rating ?? null, token_expira_em: longo.expiraEm } as Qualquer };
}
