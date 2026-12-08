// Webhook do WhatsApp Cloud API
// Deploy: supabase functions deploy whatsapp-webhook --no-verify-jwt
import { clienteAdmin } from "../_shared/supabase.ts";
import { tratarRequisicao } from "./handler.ts";

Deno.serve((req) => tratarRequisicao(req, clienteAdmin()));
