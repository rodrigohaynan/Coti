-- A chave da IA é paga por quem opera o sistema: só empresas liberadas aqui podem usá-la.
-- Sem políticas = só service role (liberar pelo SQL Editor).
create table public.ia_empresas (
  empresa_id uuid primary key references public.empresas(id) on delete cascade
);
alter table public.ia_empresas enable row level security;
revoke all on public.ia_empresas from anon, authenticated;
grant select on public.ia_empresas to service_role;
