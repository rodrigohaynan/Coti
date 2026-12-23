-- Auditoria dos anúncios: última leitura de resultados, com sugestões, a cada 6 horas.
alter table public.trafego_anuncios add column if not exists auditoria jsonb;
-- O agendador existe só no projeto hospedado (extensão pg_cron).
do $agenda$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('trafego-auditar', '23 */6 * * *', $$
  select net.http_post(
    url := 'https://snfncyzisndrvlftiywy.supabase.co/functions/v1/trafego-auditar',
    headers := jsonb_build_object('x-chave', (select chave from public.instagram_agendador)),
    body := '{}'::jsonb)
  where exists (select 1 from public.trafego_contas) $$);
  end if;
end $agenda$;
