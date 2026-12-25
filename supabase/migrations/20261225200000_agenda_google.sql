-- Visitas do CRM no Google Agenda.
create table public.agenda_google_contas (
  empresa_id      uuid primary key references public.empresas(id) on delete cascade,
  calendario      text not null unique, -- e-mail da agenda; uma agenda não serve a duas empresas
  erro            text,
  sincronizado_em timestamptz,
  criado_em       timestamptz not null default now()
);
-- O que já foi enviado. Sem chave para a visita: se ela for apagada, a linha sobra e o evento sai do Google.
create table public.agenda_google_eventos (
  visita_id  uuid primary key,
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  enviado    text not null
);
create index agenda_google_eventos_empresa on public.agenda_google_eventos (empresa_id);
-- Sem políticas = só service role.
alter table public.agenda_google_contas enable row level security;
alter table public.agenda_google_eventos enable row level security;
revoke all on public.agenda_google_contas, public.agenda_google_eventos from anon, authenticated;
grant select, insert, update, delete on public.agenda_google_contas, public.agenda_google_eventos to service_role;

do $agenda$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    create or replace function public.agenda_google_avisar() returns trigger
    language plpgsql security definer set search_path = '' as $f$
    begin
      if exists (select 1 from public.agenda_google_contas) then
        perform net.http_post(
          url := 'https://snfncyzisndrvlftiywy.supabase.co/functions/v1/agenda-google-sincronizar',
          headers := jsonb_build_object('x-chave', (select chave from public.instagram_agendador)),
          body := '{}'::jsonb);
      end if;
      return null;
    exception when others then return null; -- o Google nunca pode impedir de salvar a visita
    end $f$;
    revoke all on function public.agenda_google_avisar() from public, anon, authenticated;
    create trigger crm_visitas_google after insert or update or delete on public.crm_visitas
      for each statement execute function public.agenda_google_avisar();
    -- Repescagem: falhas do Google e mudanças no nome do cliente ou no imóvel
    perform cron.schedule('agenda-google', '*/15 * * * *', $$
  select net.http_post(
    url := 'https://snfncyzisndrvlftiywy.supabase.co/functions/v1/agenda-google-sincronizar',
    headers := jsonb_build_object('x-chave', (select chave from public.instagram_agendador)),
    body := '{}'::jsonb)
  where exists (select 1 from public.agenda_google_contas) $$);
  end if;
end $agenda$;
