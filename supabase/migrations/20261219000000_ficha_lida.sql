-- Até qual mensagem do cliente a ficha já foi completada pela leitura da conversa.
alter table public.conversas add column if not exists ficha_lida_em timestamptz;
