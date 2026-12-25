-- Lembretes que o corretor pede à secretária.
create table public.crm_lembretes (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null references public.empresas(id) on delete cascade,
  cliente_id  uuid references public.crm_clientes(id) on delete set null,
  conversa_id uuid references public.conversas(id) on delete set null, -- de quem pediu: é para lá que o lembrete vai
  texto       text not null check (length(texto) between 1 and 500),
  mensagem    text, -- texto pronto para ele mandar ao cliente
  data        date not null,
  hora        time not null,
  quando      timestamptz not null,
  avisado_em  timestamptz,
  cancelado   boolean not null default false,
  criado_em   timestamptz not null default now()
);
create index crm_lembretes_empresa on public.crm_lembretes (empresa_id, quando);
create index crm_lembretes_pendentes on public.crm_lembretes (quando) where avisado_em is null and not cancelado;
create index crm_lembretes_cliente on public.crm_lembretes (cliente_id);
create index crm_lembretes_conversa on public.crm_lembretes (conversa_id);
alter table public.crm_lembretes enable row level security; -- sem políticas = só service role
revoke all on public.crm_lembretes from anon, authenticated;
grant select, insert, update, delete on public.crm_lembretes to service_role;

do $agenda$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    create trigger crm_lembretes_google after insert or update or delete on public.crm_lembretes
      for each statement execute function public.agenda_google_avisar();
    perform cron.schedule('lembretes', '* * * * *', $$
  select net.http_post(
    url := 'https://snfncyzisndrvlftiywy.supabase.co/functions/v1/agenda-google-sincronizar',
    headers := jsonb_build_object('x-chave', (select chave from public.instagram_agendador)),
    body := '{}'::jsonb)
  where exists (select 1 from public.crm_lembretes where avisado_em is null and not cancelado and quando <= now()) $$);
  end if;
end $agenda$;
