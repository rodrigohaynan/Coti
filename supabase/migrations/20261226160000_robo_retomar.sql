-- Retomada das conversas paradas, antes de fechar a janela de 24 horas da Meta.
do $agenda$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('robo-retomar', '*/10 * * * *', $$
  select net.http_post(
    url := 'https://snfncyzisndrvlftiywy.supabase.co/functions/v1/robo-retomar',
    headers := jsonb_build_object('x-chave', (select chave from public.instagram_agendador)),
    body := '{}'::jsonb)
  where exists (select 1 from public.conversas where status = 'bot' and ultima_entrada_em between now() - interval '24 hours' and now() - interval '3 hours') $$);
  end if;
end $agenda$;
