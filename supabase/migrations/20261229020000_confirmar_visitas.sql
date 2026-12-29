-- A assistente confirma a visita com o cliente na manhã do dia, ou antes, se a janela de 24 horas da Meta for fechar.
alter table public.crm_visitas add column if not exists confirma_dia text;    -- "data hora" já tratada no dia; mudou o horário, trata de novo
alter table public.crm_visitas add column if not exists confirma_janela text; -- idem, para o aviso antes de fechar a janela
do $agenda$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('robo-retomar', '*/10 * * * *', $$
  select net.http_post(
    url := 'https://snfncyzisndrvlftiywy.supabase.co/functions/v1/robo-retomar',
    headers := jsonb_build_object('x-chave', (select chave from public.instagram_agendador)),
    body := '{}'::jsonb)
  where exists (select 1 from public.conversas where status = 'bot' and ultima_entrada_em between now() - interval '24 hours' and now() - interval '3 hours')
     or exists (select 1 from public.crm_visitas where status in ('Confirmada', 'A confirmar') and data between current_date - 1 and current_date + 3) $$);
  end if;
end $agenda$;
