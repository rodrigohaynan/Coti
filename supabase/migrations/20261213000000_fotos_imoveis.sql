-- Fotos dos imóveis: bucket público (o WhatsApp precisa baixar a imagem
-- por link), mas só membros da empresa enviam/apagam, na pasta da empresa.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('imoveis', 'imoveis', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy imoveis_fotos_enviar on storage.objects
  for insert to authenticated
  with check (bucket_id = 'imoveis' and public.eh_membro(((storage.foldername(name))[1])::uuid));

create policy imoveis_fotos_apagar on storage.objects
  for delete to authenticated
  using (bucket_id = 'imoveis' and public.eh_membro(((storage.foldername(name))[1])::uuid));
