-- DrinkFlow: public product image bucket with owner-only writes.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'product-images',
  'product-images',
  true,
  2097152,
  array['image/webp']::text[]
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'product_images_owner_insert'
  ) then
    create policy product_images_owner_insert
      on storage.objects for insert to authenticated
      with check (
        bucket_id = 'product-images'
        and exists (
          select 1 from public.profiles p
          where p.id = auth.uid() and p.role = 'owner' and p.is_active = true
        )
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'product_images_owner_update'
  ) then
    create policy product_images_owner_update
      on storage.objects for update to authenticated
      using (
        bucket_id = 'product-images'
        and exists (
          select 1 from public.profiles p
          where p.id = auth.uid() and p.role = 'owner' and p.is_active = true
        )
      )
      with check (
        bucket_id = 'product-images'
        and exists (
          select 1 from public.profiles p
          where p.id = auth.uid() and p.role = 'owner' and p.is_active = true
        )
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'product_images_owner_delete'
  ) then
    create policy product_images_owner_delete
      on storage.objects for delete to authenticated
      using (
        bucket_id = 'product-images'
        and exists (
          select 1 from public.profiles p
          where p.id = auth.uid() and p.role = 'owner' and p.is_active = true
        )
      );
  end if;
end
$$;
