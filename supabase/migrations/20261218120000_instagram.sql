-- Instagram Direct no mesmo atendimento do WhatsApp.
-- Para contas do Instagram: phone_number_id = id da conta, waba_id = id no app.
alter table public.canais_whatsapp add column if not exists tipo text not null default 'whatsapp' check (tipo in ('whatsapp', 'instagram'));
alter table public.canais_whatsapp add column if not exists conectado_em timestamptz;
alter table public.canais_whatsapp add column if not exists sincronizado_em timestamptz;
alter table public.canais_whatsapp add column if not exists erro text;

-- Chave que só o agendador conhece. Sem políticas = só service role.
create table public.instagram_agendador (
  id    boolean primary key default true check (id),
  chave text not null
);
alter table public.instagram_agendador enable row level security;
revoke all on public.instagram_agendador from anon, authenticated;
grant select on public.instagram_agendador to service_role;
