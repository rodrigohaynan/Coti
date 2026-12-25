-- Telefones de quem manda na assistente pelo WhatsApp (DDD + 8 últimos dígitos).
-- Fica em ia_empresas porque só a service role lê e muda essa tabela.
alter table public.ia_empresas add column if not exists secretaria text[] not null default '{}';
