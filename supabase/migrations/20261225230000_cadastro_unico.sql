-- Cadastro único: a mesma pessoa no WhatsApp e no Instagram fica numa ficha só.
-- Junta sozinho quando telefone, e-mail ou CPF são iguais e os nomes combinam. Com nome diferente, o CRM só sugere.

alter table public.contatos add column if not exists cliente_id uuid references public.crm_clientes(id) on delete set null;
create index if not exists contatos_cliente on public.contatos (cliente_id);
update public.contatos k set cliente_id = c.id from public.crm_clientes c where c.contato_id = k.id and k.cliente_id is null;

-- Cópia da ficha que saiu, para poder desfazer
create table if not exists public.crm_clientes_unidos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  cliente_id uuid not null references public.crm_clientes(id) on delete cascade,
  ficha jsonb not null,
  contatos uuid[] not null default '{}',
  criado_em timestamptz not null default now()
);
create index if not exists crm_clientes_unidos_cliente on public.crm_clientes_unidos (cliente_id);
create index if not exists crm_clientes_unidos_empresa on public.crm_clientes_unidos (empresa_id);
alter table public.crm_clientes_unidos enable row level security; -- sem políticas = só service role
revoke all on public.crm_clientes_unidos from anon, authenticated;
grant select, insert, update, delete on public.crm_clientes_unidos to service_role;

create or replace function public.crm_fone_chave(v text) returns text language sql immutable set search_path = '' as $$
  select case when v like 'ig:%' or length(d) < 10 then null else left(d, 2) || right(d, 8) end
  from (select case when length(x) >= 12 and x like '55%' then substr(x, 3) else x end d
        from (select regexp_replace(coalesce(v, ''), '\D', '', 'g') x) a) b
$$;
-- Palavras do nome, sem acento nem símbolo. @usuario e nomes genéricos não contam como nome
create or replace function public.crm_nome_palavras(v text) returns text[] language sql immutable set search_path = '' as $$
  select case when v is null or btrim(v) like '@%' or btrim(v) = 'Cliente do Instagram' then '{}'::text[] else
    array(select p from regexp_split_to_table(regexp_replace(lower(translate(v, 'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ',
      'aaaaaeeeeiiiiooooouuuucnaaaaaeeeeiiiiooooouuuucn')), '[^a-z]+', ' ', 'g'), ' ') with ordinality t(p, i) where length(p) > 1 order by i) end
$$;
create or replace function public.crm_nomes_combinam(a text, b text) returns boolean language sql immutable set search_path = '' as $$
  select cardinality(x) = 0 or cardinality(y) = 0 or x[1] = any(y) or y[1] = any(x)
    -- "darciasantos" combina com "Dárcia"
    or (cardinality(x) = 1 and length(y[1]) > 3 and starts_with(x[1], y[1]))
    or (cardinality(y) = 1 and length(x[1]) > 3 and starts_with(y[1], x[1]))
  from (select public.crm_nome_palavras(a) x, public.crm_nome_palavras(b) y) n
$$;
-- O que identifica a pessoa: telefone da ficha e do WhatsApp, e-mail e CPF da simulação.
create or replace function public.crm_chaves(c public.crm_clientes) returns text[] language sql stable set search_path = '' as $$
  select array_remove(array_agg(distinct k), null) from (
    select 'fone:' || public.crm_fone_chave(c.telefone) k
    union all select 'fone:' || public.crm_fone_chave(x.wa_id) from public.contatos x where x.cliente_id = c.id or x.id = c.contato_id
    union all select 'email:' || lower(btrim(c.dados->>'email')) where c.dados->>'email' like '%_@_%'
    union all select 'cpf:' || regexp_replace(l.dados->>'fin_cpf', '\D', '', 'g') from public.leads l
      join public.contatos x on x.id = l.contato_id
      where (x.cliente_id = c.id or x.id = c.contato_id) and length(regexp_replace(l.dados->>'fin_cpf', '\D', '', 'g')) = 11
  ) t
$$;

create or replace function public.crm_vazio(v jsonb) returns boolean language sql immutable set search_path = '' as $$
  select v is null or v in ('null', '""', '0', '[]', '{}', 'false', '"Indefinido"', '"Não registrado"')
$$;
-- Completa a ficha que fica com o que só a outra tinha.
create or replace function public.crm_somar(base jsonb, outra jsonb) returns jsonb language plpgsql immutable set search_path = '' as $$
declare r jsonb := coalesce(base, '{}'); k text; v jsonb;
begin
  for k, v in select * from jsonb_each(coalesce(outra, '{}')) loop
    if k in ('doneAt', 'slots', 'followups', 'followBase') then continue; -- situação do momento: vale a da ficha que fica
    elsif public.crm_vazio(r->k) then
      if not public.crm_vazio(v) or not r ? k then r := r || jsonb_build_object(k, v); end if;
    elsif jsonb_typeof(r->k) = 'object' and jsonb_typeof(v) = 'object' and k <> 'summary' then
      r := r || jsonb_build_object(k, public.crm_somar(r->k, v));
    elsif k in ('notes', 'channels', 'presented', 'asked', 'notSame') and jsonb_typeof(v) = 'array' and jsonb_typeof(r->k) = 'array' then
      r := r || jsonb_build_object(k, (r->k) || coalesce((select jsonb_agg(e) from jsonb_array_elements(v) e where not (r->k) @> jsonb_build_array(e)), '[]'));
    elsif k = 'consent' and v = '"Não deseja"' then r := r || jsonb_build_object(k, v); -- pedido para não receber mensagem sempre vale
    elsif k = 'status' and (v = '"Quente"' or (v = '"Morno"' and r->k = '"Frio"')) then r := r || jsonb_build_object(k, v);
    end if;
  end loop;
  return r;
end $$;

create or replace function public.crm_unir(p_fica uuid, p_sai uuid) returns void language plpgsql security definer set search_path = '' as $$
declare
  f public.crm_clientes; s public.crm_clientes; ks uuid[];
  etapas text[] := array['Novo contato', 'Qualificado', 'Imóveis apresentados', 'Visita agendada', 'Proposta', 'Fechado'];
begin
  select * into f from public.crm_clientes where id = p_fica for update;
  select * into s from public.crm_clientes where id = p_sai for update;
  if f.id is null or s.id is null or f.id = s.id or f.empresa_id <> s.empresa_id then return; end if;
  update public.contatos set cliente_id = s.id where id = s.contato_id and cliente_id is null;
  select coalesce(array_agg(id), '{}') into ks from public.contatos where cliente_id = s.id;
  insert into public.crm_clientes_unidos (empresa_id, cliente_id, ficha, contatos) values (f.empresa_id, f.id, to_jsonb(s), ks);
  update public.crm_clientes_unidos set cliente_id = f.id where cliente_id = s.id;
  update public.contatos set cliente_id = f.id where cliente_id = s.id;
  update public.crm_visitas set cliente_id = f.id where cliente_id = s.id;
  update public.crm_lembretes set cliente_id = f.id where cliente_id = s.id;
  delete from public.crm_clientes where id = s.id;
  update public.crm_clientes set
    contato_id = coalesce(f.contato_id, s.contato_id),
    nome = case when public.crm_nomes_combinam(f.nome, s.nome) and cardinality(public.crm_nome_palavras(f.nome)) < 2 and cardinality(public.crm_nome_palavras(s.nome)) > cardinality(public.crm_nome_palavras(f.nome)) then s.nome else f.nome end,
    -- O WhatsApp entrega celular sem o nono dígito: fica o número mais completo da mesma linha
    telefone = case when public.crm_fone_chave(f.telefone) is null then coalesce(s.telefone, f.telefone)
      when public.crm_fone_chave(f.telefone) = public.crm_fone_chave(s.telefone)
        and length(regexp_replace(s.telefone, '\D', '', 'g')) = 11 and length(regexp_replace(f.telefone, '\D', '', 'g')) = 10 then s.telefone
      else f.telefone end,
    etapa = case when array_position(etapas, s.etapa) > array_position(etapas, f.etapa) then s.etapa else f.etapa end,
    dados = public.crm_somar(f.dados, s.dados || jsonb_build_object('channels', coalesce(nullif(s.dados->'channels', '[]'), jsonb_build_array(coalesce(s.dados->>'channel', 'whatsapp')))))
      || jsonb_build_object('channels', (select jsonb_agg(distinct c) from jsonb_array_elements(
        coalesce(nullif(f.dados->'channels', '[]'), jsonb_build_array(coalesce(f.dados->>'channel', 'whatsapp')))
        || coalesce(nullif(s.dados->'channels', '[]'), jsonb_build_array(coalesce(s.dados->>'channel', 'whatsapp')))) c)),
    criado_em = least(f.criado_em, s.criado_em)
  where id = f.id;
end $$;

-- Procura outras fichas da mesma pessoa e junta nesta.
create or replace function public.crm_juntar_iguais(p_cliente uuid) returns void language plpgsql security definer set search_path = '' as $$
declare c public.crm_clientes; o record; ks text[];
begin
  select * into c from public.crm_clientes where id = p_cliente;
  ks := public.crm_chaves(c);
  if c.id is null or coalesce(cardinality(ks), 0) = 0 then return; end if;
  for o in select x.id from public.crm_clientes x
    where x.empresa_id = c.empresa_id and x.id <> c.id and public.crm_chaves(x) && ks and public.crm_nomes_combinam(x.nome, c.nome)
      and not coalesce(c.dados->'notSame', '[]') ? x.id::text and not coalesce(x.dados->'notSame', '[]') ? c.id::text
  loop perform public.crm_unir(c.id, o.id); end loop;
end $$;

-- Pelo CRM, quando o corretor decide.
create or replace function public.crm_unir_clientes(p_fica uuid, p_sai uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.crm_clientes where id in (p_fica, p_sai) and (auth.role() = 'service_role' or public.eh_membro(empresa_id))) <> 2 then
    raise exception 'Cadastro não encontrado.';
  end if;
  perform public.crm_unir(p_fica, p_sai);
end $$;

-- Contato que já tem ficha não ganha outra (CRM antigo aberto, duas chamadas juntas)
create or replace function public.crm_cliente_novo() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.contato_id is not null and exists (select 1 from public.contatos where id = new.contato_id and cliente_id <> new.id) then return null; end if;
  return new;
end $$;
create or replace function public.crm_cliente_mudou() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.contato_id is not null then update public.contatos set cliente_id = new.id where id = new.contato_id and cliente_id is null; end if;
  if pg_trigger_depth() > 1 then return null; end if;
  if tg_op = 'UPDATE' and (new.telefone, new.nome, new.contato_id, new.dados->>'email') is not distinct from (old.telefone, old.nome, old.contato_id, old.dados->>'email') then return null; end if;
  begin
    perform public.crm_juntar_iguais(new.id);
  exception when others then raise warning 'cadastro único: %', sqlerrm; -- nunca impede de salvar a ficha
  end;
  return null;
end $$;
create or replace function public.crm_lead_mudou() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.dados->>'fin_cpf' is null or (tg_op = 'UPDATE' and new.dados->>'fin_cpf' is not distinct from old.dados->>'fin_cpf') then return null; end if;
  begin
    perform public.crm_juntar_iguais(cliente_id) from public.contatos where id = new.contato_id and cliente_id is not null;
  exception when others then raise warning 'cadastro único: %', sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists crm_clientes_novo on public.crm_clientes;
create trigger crm_clientes_novo before insert on public.crm_clientes for each row execute function public.crm_cliente_novo();
drop trigger if exists crm_clientes_unico on public.crm_clientes;
create trigger crm_clientes_unico after insert or update on public.crm_clientes for each row execute function public.crm_cliente_mudou();
drop trigger if exists leads_cliente_unico on public.leads;
create trigger leads_cliente_unico after insert or update on public.leads for each row execute function public.crm_lead_mudou();

revoke execute on function public.crm_unir(uuid, uuid), public.crm_juntar_iguais(uuid), public.crm_unir_clientes(uuid, uuid), public.crm_chaves(public.crm_clientes),
  public.crm_cliente_novo(), public.crm_cliente_mudou(), public.crm_lead_mudou() from public, anon, authenticated;
grant execute on function public.crm_unir_clientes(uuid, uuid) to authenticated, service_role;
