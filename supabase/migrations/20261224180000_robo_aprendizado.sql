-- O robô aprende com as próprias conversas: lições de atendimento e nota de cada conversa.
create table public.robo_aprendizados (
  id            uuid primary key default gen_random_uuid(),
  empresa_id    uuid not null references public.empresas(id) on delete cascade,
  conversa_id   uuid references public.conversas(id) on delete set null,
  texto         text not null check (length(texto) between 10 and 300),
  motivo        text not null default '',
  ativa         boolean not null default true, -- false = o corretor recusou: não volta a ser proposta
  criado_em     timestamptz not null default now()
);
create index robo_aprendizados_empresa on public.robo_aprendizados (empresa_id, criado_em);
create index robo_aprendizados_conversa on public.robo_aprendizados (conversa_id);
create table public.robo_analises (
  conversa_id uuid primary key references public.conversas(id) on delete cascade,
  empresa_id  uuid not null references public.empresas(id) on delete cascade,
  nota        smallint not null check (nota between 0 and 10),
  resumo      text not null default '',
  faltou      jsonb not null default '[]'::jsonb, -- informação que o corretor precisa completar
  criado_em   timestamptz not null default now()
);
create index robo_analises_empresa on public.robo_analises (empresa_id, criado_em desc);
-- Sem políticas = só service role (o CRM lê e muda pela função robo-ia).
alter table public.robo_aprendizados enable row level security;
alter table public.robo_analises enable row level security;
revoke all on public.robo_aprendizados, public.robo_analises from anon, authenticated;
grant select, insert, update, delete on public.robo_aprendizados, public.robo_analises to service_role;

-- Até qual mensagem a conversa já foi analisada. As antigas contam como analisadas.
alter table public.conversas add column if not exists aprendida_em timestamptz;
update public.conversas set aprendida_em = now();

do $agenda$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('robo-aprender', '41 * * * *', $$
  select net.http_post(
    url := 'https://snfncyzisndrvlftiywy.supabase.co/functions/v1/robo-aprender',
    headers := jsonb_build_object('x-chave', (select chave from public.instagram_agendador)),
    body := '{}'::jsonb)
  where exists (select 1 from public.ia_empresas) $$);
  end if;
end $agenda$;
