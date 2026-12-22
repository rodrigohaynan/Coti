-- Tráfego pago: conta de anúncios da Meta ligada à empresa e anúncios enviados pelo CRM.
create table public.trafego_contas (
  empresa_id    uuid primary key references public.empresas(id) on delete cascade,
  access_token  text not null,
  dados         jsonb not null default '{}'::jsonb, -- conta, página e Instagram (sem segredo)
  expira_em     timestamptz,
  atualizado_em timestamptz not null default now()
);
create table public.trafego_anuncios (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null references public.empresas(id) on delete cascade,
  imovel_id   uuid references public.imoveis(id) on delete set null,
  conta_id    text not null,
  campanha_id text not null,
  conjunto_id text not null,
  anuncio_id  text not null,
  resumo      jsonb not null default '{}'::jsonb,
  criado_em   timestamptz not null default now()
);
create index trafego_anuncios_empresa on public.trafego_anuncios (empresa_id, criado_em desc);
create index trafego_anuncios_imovel on public.trafego_anuncios (imovel_id);
-- Sem políticas = só service role (a função trafego-pago confere quem está pedindo).
alter table public.trafego_contas enable row level security;
alter table public.trafego_anuncios enable row level security;
revoke all on public.trafego_contas, public.trafego_anuncios from anon, authenticated;
grant select, insert, update, delete on public.trafego_contas, public.trafego_anuncios to service_role;
