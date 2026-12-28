-- A ficha de um contato interno também fica fora do CRM
create policy crm_clientes_sem_internos on public.crm_clientes as restrictive for all to authenticated using (contato_id is null or contato_id <> all (array(select public.contatos_internos())));
