-- Endurece permissões: visitantes sem login (anon) não acessam nada,
-- e as tabelas internas só são lidas pelas Edge Functions.

revoke all on all tables in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;

revoke all on public.canais_segredos, public.webhook_eventos from anon, authenticated;

revoke execute on function public.eh_membro(uuid) from public, anon;
revoke execute on function public.eh_admin(uuid) from public, anon;
revoke execute on function public.marcar_lida(uuid) from public, anon;
grant execute on function public.eh_membro(uuid) to authenticated;
grant execute on function public.eh_admin(uuid) to authenticated;
grant execute on function public.marcar_lida(uuid) to authenticated;

-- trigger com search_path fixo
create or replace function public.tocar_atualizado_em()
returns trigger language plpgsql set search_path = public as $$
begin
  new.atualizado_em := now();
  return new;
end $$;
