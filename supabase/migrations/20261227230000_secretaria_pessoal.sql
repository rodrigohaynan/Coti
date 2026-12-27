-- Duas funções, separadas pelo telefone de quem escreve: ia_empresas.secretaria cuida de imóveis e CRM,
-- ia_empresas.secretaria_pessoal cuida da vida pessoal. Nada pessoal fica nas tabelas do CRM.
alter table public.ia_empresas add column if not exists secretaria_pessoal text[] not null default '{}';

create table public.pessoal_itens (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null references public.empresas(id) on delete cascade,
  conversa_id uuid references public.conversas(id) on delete set null, -- de quem pediu: é para lá que o aviso vai
  tipo        text not null check (tipo in ('compromisso', 'lembrete', 'conta')),
  texto       text not null check (length(texto) between 1 and 300),
  local       text,
  valor       numeric(12,2),
  data        date not null,
  hora        time not null,
  duracao     int not null default 60 check (duracao between 5 and 1440),
  quando      timestamptz not null,
  avisos      int[] not null default '{0}', -- minutos de antecedência
  proximo     timestamptz, -- próximo aviso; vazio quando já deu todos
  repetir     text check (repetir in ('diario', 'semanal', 'mensal', 'anual')),
  dia_base    smallint, -- dia do mês original: vence dia 31, em fevereiro cai no último dia e depois volta
  seguinte    boolean not null default false, -- já criou a próxima repetição
  estado      text not null default 'aberto' check (estado in ('aberto', 'feito', 'cancelado')),
  criado_em   timestamptz not null default now()
);
create index pessoal_itens_empresa on public.pessoal_itens (empresa_id, data);
create index pessoal_itens_avisos on public.pessoal_itens (proximo) where estado = 'aberto' and proximo is not null;
create index pessoal_itens_conversa on public.pessoal_itens (conversa_id);

create table public.pessoal_listas (
  id         uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  lista      text not null check (length(lista) between 1 and 60),
  item       text not null check (length(item) between 1 and 200),
  feito_em   timestamptz,
  criado_em  timestamptz not null default now()
);
create index pessoal_listas_empresa on public.pessoal_listas (empresa_id, lista);

-- sem políticas = só service role
alter table public.pessoal_itens enable row level security;
alter table public.pessoal_listas enable row level security;
revoke all on public.pessoal_itens, public.pessoal_listas from anon, authenticated;
grant select, insert, update, delete on public.pessoal_itens, public.pessoal_listas to service_role;

do $agenda$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    create trigger pessoal_itens_google after insert or update or delete on public.pessoal_itens
      for each statement execute function public.agenda_google_avisar();
    perform cron.schedule('lembretes', '* * * * *', $$
  select net.http_post(
    url := 'https://snfncyzisndrvlftiywy.supabase.co/functions/v1/agenda-google-sincronizar',
    headers := jsonb_build_object('x-chave', (select chave from public.instagram_agendador)),
    body := '{}'::jsonb)
  where exists (select 1 from public.crm_lembretes where avisado_em is null and not cancelado and quando <= now())
     or exists (select 1 from public.pessoal_itens where estado = 'aberto' and proximo <= now()) $$);
  end if;
end $agenda$;
