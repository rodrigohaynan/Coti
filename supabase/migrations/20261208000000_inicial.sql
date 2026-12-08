-- =====================================================================
-- Cotidiana Atende — esquema inicial (multiempresa)
-- Cada empresa (corretor, escritório, imobiliária...) só enxerga os
-- próprios dados graças às políticas de RLS abaixo.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Empresas e membros
-- ---------------------------------------------------------------------
create table public.empresas (
  id          uuid primary key default gen_random_uuid(),
  nome        text not null,
  segmento    text not null default 'geral'
              check (segmento in ('imobiliario', 'juridico', 'geral')),
  -- configurações livres: horário de atendimento, nome do atendente etc.
  config      jsonb not null default '{}'::jsonb,
  criado_em   timestamptz not null default now()
);

create table public.membros (
  empresa_id  uuid not null references public.empresas(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  papel       text not null default 'atendente'
              check (papel in ('dono', 'admin', 'atendente')),
  nome        text,
  criado_em   timestamptz not null default now(),
  primary key (empresa_id, user_id)
);
create index membros_user_idx on public.membros(user_id);

-- Funções auxiliares usadas pelas políticas (security definer evita
-- recursão de RLS na tabela membros).
create or replace function public.eh_membro(p_empresa uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.membros
    where empresa_id = p_empresa and user_id = auth.uid()
  );
$$;

create or replace function public.eh_admin(p_empresa uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.membros
    where empresa_id = p_empresa and user_id = auth.uid()
      and papel in ('dono', 'admin')
  );
$$;

-- ---------------------------------------------------------------------
-- Canais de WhatsApp (um número por linha)
-- ---------------------------------------------------------------------
create table public.canais_whatsapp (
  id               uuid primary key default gen_random_uuid(),
  empresa_id       uuid not null references public.empresas(id) on delete cascade,
  phone_number_id  text not null unique,      -- ID do número na Cloud API
  waba_id          text not null,             -- ID da conta WhatsApp Business
  numero_exibicao  text,                      -- ex.: +55 67 99999-9999
  nome             text,
  ativo            boolean not null default true,
  criado_em        timestamptz not null default now()
);
create index canais_empresa_idx on public.canais_whatsapp(empresa_id);

-- Tokens ficam numa tabela sem nenhuma política: só o service role
-- (Edge Functions) consegue ler.
create table public.canais_segredos (
  canal_id      uuid primary key references public.canais_whatsapp(id) on delete cascade,
  access_token  text not null,
  atualizado_em timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Contatos, conversas e mensagens
-- ---------------------------------------------------------------------
create table public.contatos (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null references public.empresas(id) on delete cascade,
  wa_id       text not null,                  -- número no formato do WhatsApp (5567...)
  nome        text,
  tags        text[] not null default '{}',
  dados       jsonb not null default '{}'::jsonb,
  criado_em   timestamptz not null default now(),
  unique (empresa_id, wa_id)
);

create table public.conversas (
  id                  uuid primary key default gen_random_uuid(),
  empresa_id          uuid not null references public.empresas(id) on delete cascade,
  contato_id          uuid not null references public.contatos(id) on delete cascade,
  canal_id            uuid not null references public.canais_whatsapp(id) on delete cascade,
  -- bot: o robô está conduzindo | aguardando: pediu humano |
  -- humano: atendente assumiu | encerrada
  status              text not null default 'bot'
                      check (status in ('bot', 'aguardando', 'humano', 'encerrada')),
  atribuida_a         uuid references auth.users(id) on delete set null,
  fluxo_id            uuid,
  fluxo_estado        jsonb not null default '{}'::jsonb,
  ultima_mensagem     text,
  ultima_mensagem_em  timestamptz,
  ultima_entrada_em   timestamptz,           -- abre a janela de 24h da Meta
  nao_lidas           integer not null default 0,
  criado_em           timestamptz not null default now()
);
create index conversas_lista_idx on public.conversas(empresa_id, ultima_mensagem_em desc);
-- No máximo uma conversa aberta por contato e canal
create unique index conversas_aberta_unica
  on public.conversas(contato_id, canal_id) where status <> 'encerrada';

create table public.mensagens (
  id             uuid primary key default gen_random_uuid(),
  empresa_id     uuid not null references public.empresas(id) on delete cascade,
  conversa_id    uuid not null references public.conversas(id) on delete cascade,
  direcao        text not null check (direcao in ('entrada', 'saida')),
  autor          text not null check (autor in ('contato', 'bot', 'atendente', 'sistema')),
  atendente_id   uuid references auth.users(id) on delete set null,
  tipo           text not null default 'texto',
  texto          text,
  conteudo       jsonb not null default '{}'::jsonb,
  wa_message_id  text unique,
  status         text not null default 'enviada'
                 check (status in ('recebida', 'pendente', 'enviada', 'entregue', 'lida', 'falhou')),
  erro           text,
  criado_em      timestamptz not null default now()
);
create index mensagens_conversa_idx on public.mensagens(conversa_id, criado_em);

-- ---------------------------------------------------------------------
-- Fluxos do robô
-- ---------------------------------------------------------------------
create table public.fluxos (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null references public.empresas(id) on delete cascade,
  nome        text not null,
  -- padrao: roda em toda conversa nova | palavra_chave: só quando a
  -- primeira mensagem contém uma das palavras
  gatilho     text not null default 'padrao' check (gatilho in ('padrao', 'palavra_chave')),
  palavras    text[] not null default '{}',
  definicao   jsonb not null,
  ativo       boolean not null default true,
  criado_em   timestamptz not null default now()
);
create index fluxos_empresa_idx on public.fluxos(empresa_id) where ativo;

alter table public.conversas
  add constraint conversas_fluxo_fk foreign key (fluxo_id)
  references public.fluxos(id) on delete set null;

-- ---------------------------------------------------------------------
-- Leads / casos (funil)
-- ---------------------------------------------------------------------
create table public.leads (
  id           uuid primary key default gen_random_uuid(),
  empresa_id   uuid not null references public.empresas(id) on delete cascade,
  contato_id   uuid not null references public.contatos(id) on delete cascade,
  conversa_id  uuid references public.conversas(id) on delete set null,
  origem       text not null default 'whatsapp',
  etapa        text not null default 'novo',
  dados        jsonb not null default '{}'::jsonb,
  observacoes  text,
  criado_em    timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index leads_empresa_idx on public.leads(empresa_id, criado_em desc);

-- ---------------------------------------------------------------------
-- Módulo imobiliário: catálogo de imóveis
-- ---------------------------------------------------------------------
create table public.imoveis (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null references public.empresas(id) on delete cascade,
  codigo      text not null,
  titulo      text not null,
  finalidade  text not null default 'venda' check (finalidade in ('venda', 'aluguel')),
  tipo        text,
  bairro      text,
  cidade      text,
  valor       numeric(14, 2),
  quartos     integer,
  area_m2     numeric(10, 2),
  descricao   text,
  foto_url    text,
  link        text,
  ativo       boolean not null default true,
  criado_em   timestamptz not null default now(),
  unique (empresa_id, codigo)
);

-- ---------------------------------------------------------------------
-- Respostas rápidas do painel
-- ---------------------------------------------------------------------
create table public.respostas_rapidas (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null references public.empresas(id) on delete cascade,
  atalho      text not null,
  texto       text not null,
  unique (empresa_id, atalho)
);

-- ---------------------------------------------------------------------
-- Registro bruto dos webhooks (depuração)
-- ---------------------------------------------------------------------
create table public.webhook_eventos (
  id          bigint generated always as identity primary key,
  recebido_em timestamptz not null default now(),
  corpo       jsonb not null,
  erro        text
);

-- =====================================================================
-- RLS
-- =====================================================================
alter table public.empresas          enable row level security;
alter table public.membros           enable row level security;
alter table public.canais_whatsapp   enable row level security;
alter table public.canais_segredos   enable row level security;
alter table public.contatos          enable row level security;
alter table public.conversas         enable row level security;
alter table public.mensagens         enable row level security;
alter table public.fluxos            enable row level security;
alter table public.leads             enable row level security;
alter table public.imoveis           enable row level security;
alter table public.respostas_rapidas enable row level security;
alter table public.webhook_eventos   enable row level security;
-- canais_segredos e webhook_eventos: sem políticas = só service role.

create policy empresas_ver on public.empresas
  for select using (public.eh_membro(id));
create policy empresas_editar on public.empresas
  for update using (public.eh_admin(id)) with check (public.eh_admin(id));

create policy membros_ver on public.membros
  for select using (public.eh_membro(empresa_id));
create policy membros_gerir on public.membros
  for all using (public.eh_admin(empresa_id)) with check (public.eh_admin(empresa_id));

create policy canais_ver on public.canais_whatsapp
  for select using (public.eh_membro(empresa_id));
create policy canais_gerir on public.canais_whatsapp
  for update using (public.eh_admin(empresa_id)) with check (public.eh_admin(empresa_id));

-- Tabelas de trabalho do dia a dia: qualquer membro lê e altera.
do $$
declare t text;
begin
  foreach t in array array['contatos', 'conversas', 'leads', 'imoveis', 'respostas_rapidas'] loop
    execute format(
      'create policy %1$s_membros on public.%1$s for all
         using (public.eh_membro(empresa_id))
         with check (public.eh_membro(empresa_id))', t);
  end loop;
end $$;

-- Mensagens: membros leem; o envio passa pela Edge Function.
create policy mensagens_ver on public.mensagens
  for select using (public.eh_membro(empresa_id));

-- Fluxos: membros leem, admins alteram.
create policy fluxos_ver on public.fluxos
  for select using (public.eh_membro(empresa_id));
create policy fluxos_gerir on public.fluxos
  for all using (public.eh_admin(empresa_id)) with check (public.eh_admin(empresa_id));

-- =====================================================================
-- Funções de apoio
-- =====================================================================

-- Cria uma empresa já com o usuário atual como dono.
create or replace function public.criar_empresa(p_nome text, p_segmento text default 'geral')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'É preciso estar logado';
  end if;
  insert into public.empresas (nome, segmento) values (p_nome, p_segmento)
    returning id into v_id;
  insert into public.membros (empresa_id, user_id, papel) values (v_id, auth.uid(), 'dono');
  return v_id;
end $$;
revoke execute on function public.criar_empresa(text, text) from public, anon;
grant execute on function public.criar_empresa(text, text) to authenticated;

-- Zera o contador de não lidas quando o atendente abre a conversa.
create or replace function public.marcar_lida(p_conversa uuid)
returns void language sql security invoker set search_path = public as $$
  update public.conversas set nao_lidas = 0 where id = p_conversa;
$$;

-- Mantém atualizado_em dos leads
create or replace function public.tocar_atualizado_em()
returns trigger language plpgsql as $$
begin
  new.atualizado_em := now();
  return new;
end $$;
create trigger leads_atualizado before update on public.leads
  for each row execute function public.tocar_atualizado_em();

-- Tempo real para o painel
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.conversas, public.mensagens, public.leads;
  end if;
end $$;

-- =====================================================================
-- Funções usadas pelas Edge Functions (service role)
-- =====================================================================

-- Atualiza a conversa quando chega mensagem do contato (atômico).
create or replace function public.registrar_entrada(p_conversa uuid, p_texto text, p_quando timestamptz)
returns void language sql security definer set search_path = public as $$
  update public.conversas
     set ultima_mensagem    = left(p_texto, 200),
         ultima_mensagem_em = p_quando,
         ultima_entrada_em  = p_quando,
         nao_lidas          = nao_lidas + 1
   where id = p_conversa;
$$;

-- Atualiza o status de entrega sem "voltar" (ex.: lida -> entregue).
create or replace function public.atualizar_status_mensagem(p_wamid text, p_status text, p_erro text)
returns void language sql security definer set search_path = public as $$
  update public.mensagens m
     set status = p_status,
         erro   = coalesce(p_erro, m.erro)
   where m.wa_message_id = p_wamid
     and (p_status = 'falhou'
          or array_position(array['pendente','enviada','entregue','lida'], p_status)
             > coalesce(array_position(array['pendente','enviada','entregue','lida'], m.status), 0));
$$;

revoke execute on function public.registrar_entrada(uuid, text, timestamptz) from public, anon, authenticated;
revoke execute on function public.atualizar_status_mensagem(text, text, text) from public, anon, authenticated;
