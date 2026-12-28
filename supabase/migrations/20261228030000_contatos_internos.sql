-- Números do próprio corretor (secretária) não são clientes: ficam fora do CRM, com as conversas e as fichas.
alter table public.contatos add column if not exists interno boolean not null default false;
create index if not exists contatos_internos_empresa on public.contatos (empresa_id) where interno;

create or replace function public.contatos_internos() returns setof uuid language sql stable security definer set search_path = '' as $$
  select id from public.contatos where interno and public.eh_membro(empresa_id)
$$;
create or replace function public.conversas_internas() returns setof uuid language sql stable security definer set search_path = '' as $$
  select c.id from public.conversas c join public.contatos k on k.id = c.contato_id where k.interno and public.eh_membro(k.empresa_id)
$$;
revoke execute on function public.contatos_internos(), public.conversas_internas() from public, anon;
grant execute on function public.contatos_internos(), public.conversas_internas() to authenticated, service_role;

create policy contatos_sem_internos on public.contatos as restrictive for all to authenticated using (not interno);
create policy conversas_sem_internas on public.conversas as restrictive for all to authenticated using (contato_id <> all (array(select public.contatos_internos())));
create policy leads_sem_internos on public.leads as restrictive for all to authenticated using (contato_id <> all (array(select public.contatos_internos())));
create policy mensagens_sem_internas on public.mensagens as restrictive for all to authenticated using (conversa_id <> all (array(select public.conversas_internas())));

-- Contato interno nunca ganha ficha
create or replace function public.crm_cliente_novo() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.contato_id is not null and exists (select 1 from public.contatos where id = new.contato_id and (interno or cliente_id <> new.id)) then return null; end if;
  return new;
end $$;

update public.contatos k set interno = true, cliente_id = null from public.ia_empresas i
  where i.empresa_id = k.empresa_id and public.crm_fone_chave(k.wa_id) = any (i.secretaria || i.secretaria_pessoal);
