-- Assistentes para todas as empresas do Atende: cada empresa cadastra quem manda na assistente e com qual função.
-- 'negocio' cuida de clientes e agenda da empresa; 'pessoal' cuida da vida da pessoa, separada por telefone.
create table public.assistente_pessoas (
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  fone       text not null check (fone ~ '^\d{10}$'), -- DDD + 8 últimos dígitos
  nome       text not null default '' check (length(nome) <= 60),
  funcao     text not null check (funcao in ('negocio', 'pessoal')),
  criado_em  timestamptz not null default now(),
  primary key (empresa_id, fone)
);
-- Sem políticas = só service role: o painel lê e muda pela função robo-ia.
alter table public.assistente_pessoas enable row level security;
revoke all on public.assistente_pessoas from anon, authenticated;
grant select, insert, update, delete on public.assistente_pessoas to service_role;

-- Quem já mandava continua mandando. As colunas antigas de ia_empresas deixam de ser usadas.
insert into public.assistente_pessoas (empresa_id, fone, nome, funcao)
select i.empresa_id, f, coalesce(left(e.config->'ia'->>'corretor', 60), ''), 'pessoal'
  from public.ia_empresas i join public.empresas e on e.id = i.empresa_id cross join unnest(i.secretaria_pessoal) f
on conflict do nothing;
insert into public.assistente_pessoas (empresa_id, fone, nome, funcao)
select i.empresa_id, f, coalesce(left(e.config->'ia'->>'corretor', 60), ''), 'negocio'
  from public.ia_empresas i join public.empresas e on e.id = i.empresa_id cross join unnest(i.secretaria) f
on conflict do nothing;

-- A vida pessoal é de cada pessoa, não da empresa.
alter table public.pessoal_itens add column if not exists fone text;
alter table public.pessoal_listas add column if not exists fone text;
update public.pessoal_itens t set fone = i.secretaria_pessoal[1] from public.ia_empresas i where i.empresa_id = t.empresa_id and t.fone is null;
update public.pessoal_listas t set fone = i.secretaria_pessoal[1] from public.ia_empresas i where i.empresa_id = t.empresa_id and t.fone is null;

-- Ligação com o sistema da própria empresa (CRM, pedidos, jurídico). O sistema diz quais ferramentas a assistente pode usar.
create table public.conectores (
  empresa_id  uuid primary key references public.empresas(id) on delete cascade,
  url         text not null check (url like 'https://%' and length(url) <= 500),
  segredo     text not null,
  nome        text not null default '',
  ferramentas jsonb not null default '[]'::jsonb,
  ativo       boolean not null default false,
  erro        text,
  testado_em  timestamptz,
  criado_em   timestamptz not null default now()
);
alter table public.conectores enable row level security; -- sem políticas = só service role
revoke all on public.conectores from anon, authenticated;
grant select, insert, update, delete on public.conectores to service_role;

-- Quem opera o Atende: pode liberar a IA (que gasta a chave do sistema) nas empresas de que participa.
create table public.operadores (user_id uuid primary key references auth.users(id) on delete cascade);
alter table public.operadores enable row level security; -- sem políticas = só service role
revoke all on public.operadores from anon, authenticated;
grant select on public.operadores to service_role;
insert into public.operadores select distinct m.user_id from public.membros m join public.ia_empresas i on i.empresa_id = m.empresa_id where m.papel = 'dono';
