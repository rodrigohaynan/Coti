-- Formulário do WhatsApp (Flow) com caixas de marcar, criado na Meta no primeiro uso: { id, modo } ou { erro, em }.
alter table public.canais_whatsapp add column if not exists fluxo_lista jsonb;
