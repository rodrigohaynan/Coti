-- Robô com IA: limite diário de uso e avisos no celular (Web Push).

-- Quantas respostas a IA deu por dia (controle de gasto)
create table public.robo_uso (
  empresa_id     uuid not null references public.empresas(id) on delete cascade,
  dia            date not null,
  respostas      integer not null default 0,
  tokens_entrada bigint not null default 0,
  tokens_saida   bigint not null default 0,
  primary key (empresa_id, dia)
);
alter table public.robo_uso enable row level security;
create policy robo_uso_ver on public.robo_uso for select to authenticated
  using (public.eh_membro(empresa_id));
revoke all on public.robo_uso from anon, authenticated;
grant select on public.robo_uso to authenticated;

create function public.somar_uso_robo(p_empresa uuid, p_dia date, p_entrada bigint, p_saida bigint)
returns void language sql security definer set search_path = public as $$
  insert into public.robo_uso as u (empresa_id, dia, respostas, tokens_entrada, tokens_saida)
  values (p_empresa, p_dia, 1, p_entrada, p_saida)
  on conflict (empresa_id, dia) do update
    set respostas      = u.respostas + 1,
        tokens_entrada = u.tokens_entrada + excluded.tokens_entrada,
        tokens_saida   = u.tokens_saida + excluded.tokens_saida;
$$;
revoke execute on function public.somar_uso_robo(uuid, date, bigint, bigint) from public, anon, authenticated;
grant execute on function public.somar_uso_robo(uuid, date, bigint, bigint) to service_role;

-- Aparelhos que recebem avisos. Só a função robo-ia grava; cada pessoa vê os seus.
create table public.avisos_aparelhos (
  endpoint   text primary key,
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  p256dh     text not null,
  auth       text not null,
  criado_em  timestamptz not null default now()
);
create index avisos_aparelhos_empresa_idx on public.avisos_aparelhos(empresa_id);
create index avisos_aparelhos_user_idx on public.avisos_aparelhos(user_id);
alter table public.avisos_aparelhos enable row level security;
revoke all on public.avisos_aparelhos from anon, authenticated;

-- Par de chaves do servidor de avisos, criado no primeiro uso. Sem políticas = só service role.
create table public.avisos_chaves (
  id      boolean primary key default true check (id),
  publica text not null,
  privada jsonb not null
);
alter table public.avisos_chaves enable row level security;
revoke all on public.avisos_chaves from anon, authenticated;
grant all on public.robo_uso, public.avisos_aparelhos, public.avisos_chaves to service_role;

-- Só uma resposta por vez em cada conversa, mesmo com mensagens quase juntas.
alter table public.conversas add column if not exists robo_ocupado_ate timestamptz;
create function public.ocupar_robo(p_conversa uuid, p_segundos integer)
returns boolean language sql security definer set search_path = public as $$
  with ocupada as (
    update public.conversas
       set robo_ocupado_ate = now() + make_interval(secs => p_segundos)
     where id = p_conversa and (robo_ocupado_ate is null or robo_ocupado_ate < now())
    returning 1
  )
  select exists (select 1 from ocupada);
$$;
revoke execute on function public.ocupar_robo(uuid, integer) from public, anon, authenticated;
grant execute on function public.ocupar_robo(uuid, integer) to service_role;
