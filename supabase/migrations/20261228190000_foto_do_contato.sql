-- Foto de perfil do contato: a do Instagram é copiada sozinha; a do WhatsApp a pessoa adiciona no painel,
-- porque a Meta não entrega. É dado de cliente: bucket fechado, só a empresa abre.
alter table public.contatos
  add column if not exists foto text,                              -- caminho no bucket "perfis"
  add column if not exists foto_vence timestamptz default now();   -- quando conferir de novo no Instagram
create index if not exists contatos_foto_vence on public.contatos (empresa_id, foto_vence) where wa_id like 'ig:%';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('perfis', 'perfis', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy perfis_ver on storage.objects for select to authenticated
  using (case when bucket_id = 'perfis' then public.eh_membro(((storage.foldername(name))[1])::uuid) else false end);
create policy perfis_enviar on storage.objects for insert to authenticated
  with check (case when bucket_id = 'perfis' then public.eh_membro(((storage.foldername(name))[1])::uuid) else false end);
create policy perfis_apagar on storage.objects for delete to authenticated
  using (case when bucket_id = 'perfis' then public.eh_membro(((storage.foldername(name))[1])::uuid) else false end);
