-- Resultado da assinatura do app na conta do Instagram: 'ok' ou o erro da Meta. Nulo = ainda não tentou.
alter table public.canais_whatsapp add column if not exists assinatura text;
